# PB Abbey · install the scan agent on this PC (run by "Installer.bat").
# Copies agent.ps1 to %LOCALAPPDATA%\PBScan, saves the settings, and starts it
# hidden at every Windows log-on. Needs no admin rights. Undo: Desinstaller.bat.
$ErrorActionPreference = 'Stop'
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$dest = "$env:LOCALAPPDATA\PBScan"
New-Item -ItemType Directory -Force -Path $dest | Out-Null

$keyFile = Join-Path $here 'cle-scanner.txt'
$oldCfg = Join-Path $dest 'config.json'
if (Test-Path $keyFile) { $key = (Get-Content -Raw $keyFile).Trim() }
elseif (Test-Path $oldCfg) { $key = (Get-Content -Raw $oldCfg | ConvertFrom-Json).key }   # update: keep the key already installed
else { throw "Le fichier cle-scanner.txt manque a cote de l'installateur." }

# Classic installer, or the Microsoft Store / winget (MSIX) version via its app alias.
$naps2 = @("$env:ProgramFiles\NAPS2\NAPS2.Console.exe", "${env:ProgramFiles(x86)}\NAPS2\NAPS2.Console.exe", "$env:LOCALAPPDATA\Microsoft\WindowsApps\NAPS2.Console.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $naps2) { Write-Host "ATTENTION : NAPS2 n'est pas encore installe (https://www.naps2.com). Installez-le, puis relancez Installer.bat." -ForegroundColor Yellow; $naps2 = "$env:ProgramFiles\NAPS2\NAPS2.Console.exe" }

@{
  api = 'https://api.pbabbey.com/functions/v1/scandevice'
  key = $key
  naps2 = $naps2
  driver = 'twain'
  device = 'FUJITSU fi-6130dj'
  dpi = 300
  pagesize = 'a4'
  bitdepth = 'color'
} | ConvertTo-Json | Set-Content -Encoding UTF8 (Join-Path $dest 'config.json')
Copy-Item -Force (Join-Path $here 'agent.ps1') (Join-Path $dest 'agent.ps1')

# Start hidden at log-on (current user, no admin needed), and right now.
$taskName = 'PB Abbey Scanner'
# Launched through a tiny VBScript so no window ever appears (nothing to close by mistake).
$vbs = Join-Path $dest 'start-agent.vbs'
Set-Content -Encoding ASCII $vbs ('CreateObject("WScript.Shell").Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -File ""' + "$dest\agent.ps1" + '""", 0, False')
$action = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\wscript.exe" -Argument "`"$vbs`""
# At log-on, and every 5 minutes as a watchdog (the agent itself refuses to run twice).
$t1 = New-ScheduledTaskTrigger -AtLogOn -User (whoami)
$t2 = New-ScheduledTaskTrigger -Once -At (Get-Date).Date -RepetitionInterval (New-TimeSpan -Minutes 5)
$trigger = @($t1, $t2)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -StartWhenAvailable
Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue
Start-ScheduledTask -TaskName $taskName

Start-Sleep -Seconds 4
Write-Host ''
Write-Host 'Installe. Le scanner est relie a l''app : cliquez sur "Scanner" dans la page Upload.' -ForegroundColor Green
Write-Host "Journal : $dest\agent.log"
