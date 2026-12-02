# PB Abbey · scan agent (Windows, PowerShell 5.1+)
#
# Runs quietly on the PC that the document scanner is plugged into. It waits for
# a "Scan" click in the app (pbabbey.com, Receipts & VAT or Carnas Upload page),
# scans the pile in the feeder with NAPS2, and sends the PDF back to the app, which
# then reads the receipts as usual. The page the click came from decides where the
# receipts go. Nothing else on the PC is read or changed.
#
# Config: %LOCALAPPDATA%\PBScan\config.json (written by install.ps1)
# Log:    %LOCALAPPDATA%\PBScan\agent.log
param(
  [string]$Home_ = "$env:LOCALAPPDATA\PBScan",
  [string]$FakeScan = '',   # test only: send this PDF instead of scanning
  [switch]$Once              # test only: handle one request then stop
)
$ErrorActionPreference = 'Stop'
$Version = '1.5.0'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$cfg = Get-Content -Raw -Path (Join-Path $Home_ 'config.json') | ConvertFrom-Json
$Api = $cfg.api
$Headers = @{ 'x-scan-key' = $cfg.key }
$Naps2 = if ($cfg.naps2) { $cfg.naps2 } else { 'C:\Program Files\NAPS2\NAPS2.Console.exe' }
$Work = Join-Path $Home_ 'scans'
$Sent = Join-Path $Work 'envoyes'
New-Item -ItemType Directory -Force -Path $Work, $Sent | Out-Null
$LogFile = Join-Path $Home_ 'agent.log'

function Log($m) {
  try {
    if ((Test-Path $LogFile) -and (Get-Item $LogFile).Length -gt 1MB) { Move-Item -Force $LogFile "$LogFile.old" }
    Add-Content -Path $LogFile -Value ("{0}  {1}" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $m)
  } catch { }
}

function Call($action, $id = '', $body = $null, $file = '', $extra = '') {
  $u = "$Api`?action=$action"
  if ($id) { $u += "&id=$id" }
  if ($extra) { $u += $extra }
  if ($file) {
    return Invoke-RestMethod -Method Post -Uri $u -Headers $Headers -InFile $file -ContentType 'application/pdf' -TimeoutSec 600
  }
  $json = if ($body) { $body | ConvertTo-Json -Compress } else { '{}' }
  return Invoke-RestMethod -Method Post -Uri $u -Headers $Headers -Body $json -ContentType 'application/json' -TimeoutSec 60
}

function PageCount($pdf) {
  try {
    $t = [IO.File]::ReadAllText($pdf, [Text.Encoding]::GetEncoding(28591))
    return ([regex]::Matches($t, '/Type\s*/Page[^s]')).Count
  } catch { return $null }
}

# Run NAPS2 with no window at all (a visible console could be closed by mistake),
# output to files. Returns the Process.
function StartHidden($argList, $outFile, $errFile) {
  $si = New-Object Diagnostics.ProcessStartInfo
  $si.FileName = $env:ComSpec
  $si.Arguments = '/c ""' + $Naps2 + '" ' + ($argList -join ' ') + ' > "' + $outFile + '" 2> "' + $errFile + '""'
  $si.UseShellExecute = $false; $si.CreateNoWindow = $true
  return [Diagnostics.Process]::Start($si)
}

function Scan($req) {
  $out = Join-Path $Work ("scan_{0}.pdf" -f (Get-Date -Format 'yyyyMMdd_HHmmss'))
  if ($FakeScan) { Copy-Item $FakeScan $out; return $out }
  if (-not (Test-Path $Naps2)) { throw "NAPS2 n'est pas installe ($Naps2)" }
  # NAPS2 settings come from config.json (no NAPS2 profile needed): driver + scanner
  # name, feeder (or both sides), resolution, colour, straightened pages.
  $source = if ($req.options.duplex) { 'duplex' } else { 'feeder' }
  $a = @('-o', "`"$out`"", '--noprofile', '--driver', $cfg.driver, '--device', "`"$($cfg.device)`"",
         '--source', $source, '--dpi', "$($cfg.dpi)", '--pagesize', $(if ($cfg.pagesize) { $cfg.pagesize } else { 'a4' }), '--bitdepth', $cfg.bitdepth, '--deskew', '--force', '-v')
  $p = StartHidden $a (Join-Path $Home_ 'naps2.out') (Join-Path $Home_ 'naps2.err')
  # Tell the server we're alive while scanning; give up if no new page for 3 minutes
  # (a driver error window nobody closes — jam, double feed — would block forever).
  $outLog = Join-Path $Home_ 'naps2.out'; $lastPages = -1; $lastChange = Get-Date
  while (-not $p.WaitForExit(15000)) {
    $st = $null; try { $st = Call 'status' $req.id @{ status = 'scanning' } } catch { }
    if ($st -and $st.cancel) {
      Get-Process NAPS2.Console, NAPS2.Worker -ErrorAction SilentlyContinue | Stop-Process -Force
      throw 'CANCELLED'
    }
    $n = ([regex]::Matches((Get-Content -Raw $outLog -ErrorAction SilentlyContinue) + '', 'Scanned page')).Count
    if ($n -ne $lastPages) { $lastPages = $n; $lastChange = Get-Date }
    elseif (((Get-Date) - $lastChange).TotalMinutes -ge 3) {
      Get-Process NAPS2.Console, NAPS2.Worker -ErrorAction SilentlyContinue | Stop-Process -Force
      throw "Le scanner s'est arrete apres $n page(s) : bourrage ou double feuille ? Fermez la fenetre d'erreur a l'ecran, retirez les tickets coinces et relancez."
    }
  }
  if (-not (Test-Path $out) -or (Get-Item $out).Length -lt 200) {
    $err = (Get-Content -Raw (Join-Path $Home_ 'naps2.err') -ErrorAction SilentlyContinue) + (Get-Content -Raw (Join-Path $Home_ 'naps2.out') -ErrorAction SilentlyContinue)
    Log "NAPS2 exit $($p.ExitCode): $err"
    if ($err -match 'feeder|paper|empty|vide|no pages|No scanned pages|0 page') { throw 'Aucune feuille dans le scanner : posez les tickets dans le bac du haut.' }
    throw 'Le scanner n''a rien renvoye : verifiez qu''il est allume et branche.'
  }
  return (DropBlankPages $out)
}

# Blank faces (the empty back of a till receipt when scanning both sides) are removed
# before sending. Measured on real scans (pixels darker than light grey): a blank face
# with show-through ~0.6 %, the palest face with real print ~7 %. Threshold 2 %; if anything goes wrong
# the scan is sent untouched.
function NapsRun($argList) {
  $p = StartHidden $argList (Join-Path $Home_ 'naps2b.out') (Join-Path $Home_ 'naps2b.err')
  $p.WaitForExit()
  return $p.ExitCode
}
function DarkShare($jpg) {
  Add-Type -AssemblyName System.Drawing
  $img = [Drawing.Image]::FromFile($jpg)
  try {
    $w = 300; $h = [int]($img.Height * $w / $img.Width)
    $bmp = New-Object Drawing.Bitmap($img, $w, $h)
    $dark = 0
    for ($y = 0; $y -lt $h; $y += 1) { for ($x = 0; $x -lt $w; $x += 1) {
      $c = $bmp.GetPixel($x, $y)
      if ((0.299 * $c.R + 0.587 * $c.G + 0.114 * $c.B) -lt 200) { $dark++ }
    } }
    $bmp.Dispose()
    return $dark / ($w * $h)
  } finally { $img.Dispose() }
}
function DropBlankPages($pdf) {
  try {
    $dir = $pdf -replace '\.pdf$', '_pages'
    New-Item -ItemType Directory -Force -Path $dir | Out-Null
    NapsRun @('-i', "`"$pdf`"", '-o', "`"$dir\p_`$(nnnn).jpg`"", '-n', '0', '--force') | Out-Null
    $pages = @(Get-ChildItem $dir -Filter *.jpg | Sort-Object Name)
    if ($pages.Count -eq 0) { return $pdf }
    $keep = @($pages | Where-Object { (DarkShare $_.FullName) -ge 0.02 })
    Log ("pages: {0} scannee(s), {1} blanche(s) retiree(s)" -f $pages.Count, ($pages.Count - $keep.Count))
    $script:BlankPages = $pages.Count - $keep.Count
    if ($keep.Count -eq 0) { throw 'Toutes les pages sont blanches : les tickets etaient-ils a l''envers ? Cochez "Both sides".' }
    if ($keep.Count -eq $pages.Count) { return $pdf }
    $out2 = $pdf -replace '\.pdf$', '_net.pdf'
    NapsRun @('-i', "`"$(($keep | ForEach-Object FullName) -join ';')`"", '-o', "`"$out2`"", '-n', '0', '--force') | Out-Null
    if ((Test-Path $out2) -and (Get-Item $out2).Length -gt 200) { Remove-Item -Force $pdf; return $out2 }
    return $pdf
  } catch {
    if ($_.Exception.Message -like 'Toutes les pages*') { throw }
    Log "tri des pages blanches ignore : $($_.Exception.Message)"
    return $pdf
  } finally { Remove-Item -Recurse -Force $dir -ErrorAction SilentlyContinue }
}

function Handle($req) {
  Log "demande $($req.id) -> $($req.workspace)"
  try {
    $st0 = Call 'status' $req.id @{ status = 'scanning' }
    if ($st0 -and $st0.cancel) { throw 'CANCELLED' }
    $script:BlankPages = 0
    $pdf = Scan $req
    $pages = PageCount $pdf
    Call 'status' $req.id @{ status = 'uploading'; pages = $pages } | Out-Null
    $tries = 0
    while ($true) {
      try { $r = Call 'upload' $req.id $null $pdf "&pages=$pages&blank=$(if ($req.options.duplex) { 0 } else { $script:BlankPages })"; break }
      catch {
        $tries++
        Log "envoi rate ($tries): $($_.Exception.Message)"
        if ($tries -ge 10) { throw "Envoi impossible : $($_.Exception.Message)" }
        Start-Sleep -Seconds ([Math]::Min(60, 5 * $tries))
      }
    }
    Move-Item -Force $pdf (Join-Path $Sent (Split-Path $pdf -Leaf))
    Log "ok $($req.id): $pages page(s), job $($r.job_id)"
  } catch {
    $m = $_.Exception.Message
    if ($m -eq 'CANCELLED') { Log "annule depuis l'app $($req.id)"; return }
    Log "erreur $($req.id): $m"
    try { Call 'status' $req.id @{ status = 'error'; error = $m } | Out-Null } catch { }
  }
}

# Only one agent at a time.
$mutex = New-Object Threading.Mutex($false, 'Global\PBAbbeyScanAgent')
if (-not $mutex.WaitOne(0)) { exit 0 }

# Keep 60 days of sent scans as a local copy.
Get-ChildItem $Sent -Filter *.pdf -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-60) } | Remove-Item -Force -ErrorAction SilentlyContinue

Log "agent $Version demarre"
$fails = 0
while ($true) {
  try {
    $r = Call 'poll' '' $null '' "&wait=25&v=$Version"
    $fails = 0
    if ($r.request) { Handle $r.request; if ($Once) { break } }
  } catch {
    $fails++
    if ($fails -le 3 -or $fails % 60 -eq 0) { Log "pas de connexion ($fails): $($_.Exception.Message)" }
    Start-Sleep -Seconds ([Math]::Min(60, 5 * $fails))
  }
}
