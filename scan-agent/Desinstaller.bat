@echo off
rem Retire le lien scanner / app. Le scanner, ses pilotes et NAPS2 restent installes.
schtasks /End /TN "PB Abbey Scanner" >nul 2>&1
schtasks /Delete /TN "PB Abbey Scanner" /F
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.CommandLine -like '*PBScan\agent.ps1*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }"
rmdir /S /Q "%LOCALAPPDATA%\PBScan"
echo Desinstalle.
pause
