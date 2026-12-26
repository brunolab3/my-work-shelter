# work-shelter on Windows (partial support: README.md): the counterpart of ./shelter.
# Run from anywhere:  powershell -ExecutionPolicy Bypass -File <this folder>\shelter.ps1  [-NoWindow]
# Installs what it needs the first time (Node 22 if missing, dependencies, CC0 assets, the build) and opens the game.
param([switch]$NoWindow)
$ErrorActionPreference = 'Stop'
$Root = $PSScriptRoot
Set-Location $Root
$NodeVersion = '22.20.0'
# official SHA-256 sums (https://nodejs.org/dist/v22.20.0/SHASUMS256.txt): nothing that doesn't match is run
$NodeSums = @{ 'x64' = 'bb819d6eb8f5bfda294bbc83a7e4ec6539da67c4233d54b0d655b9248b15e29d'; 'arm64' = 'b12919e609b4fa1176ba8a155b49f761419a0c7cc97b42e6be09874a3f760ab6' }
function Say($text, $color = 'Yellow') { Write-Host $text -ForegroundColor $color }
function Fail($text) { Write-Host $text -ForegroundColor Red; exit 1 }

Write-Host '== work-shelter =='
# Folders under C:\ (not under your profile) are writable by other accounts on this PC by default: they could change
# the code this runs
$UserHome = [Environment]::GetFolderPath('UserProfile')
if (-not $Root.StartsWith($UserHome + '\', [StringComparison]::OrdinalIgnoreCase)) {
  Say "Warning: $Root is outside your user folder ($UserHome). Other accounts on this PC may be able to change it; move work-shelter under your user folder."
}

# 1. Node 22+: the one on PATH, else a portable copy in your own folder (%LOCALAPPDATA%), checked against its sum
$Node = $null
$OnPath = Get-Command node.exe -ErrorAction SilentlyContinue
if ($OnPath -and [int](& $OnPath.Source -p "process.versions.node.split('.')[0]") -ge 22) { $Node = $OnPath.Source }
else {
  $Arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $Runtime = Join-Path $env:LOCALAPPDATA 'work-shelter\runtime'
  $Dir = Join-Path $Runtime "node-v$NodeVersion-win-$Arch"
  if (-not (Test-Path (Join-Path $Dir 'node.exe'))) {
    Say "Node 22 or later not found. Downloading a portable one for work-shelter (this time only)..."
    New-Item -ItemType Directory -Force -Path $Runtime | Out-Null
    $Zip = Join-Path $Runtime 'node.zip'
    try { Invoke-WebRequest "https://nodejs.org/dist/v$NodeVersion/node-v$NodeVersion-win-$Arch.zip" -OutFile $Zip -UseBasicParsing }
    catch { Fail 'Could not download Node. Check the connection or install Node 22 from https://nodejs.org' }
    if ((Get-FileHash $Zip -Algorithm SHA256).Hash.ToLower() -ne $NodeSums[$Arch]) { Remove-Item $Zip; Fail "The downloaded Node doesn't match its official sum: not using it. Install Node 22 from https://nodejs.org" }
    Expand-Archive $Zip -DestinationPath $Runtime -Force; Remove-Item $Zip
  }
  $Node = Join-Path $Dir 'node.exe'
  $env:Path = "$Dir;$env:Path"
}
$Npm = Join-Path (Split-Path $Node) 'npm.cmd'
if (-not (Test-Path $Npm)) { $Npm = 'npm.cmd' }

# 2. Claude Code (dwellers need it)
if (-not (Get-Command claude -ErrorAction SilentlyContinue) -and -not (Test-Path "$UserHome\.local\bin\claude.exe")) {
  Say "Warning: Claude Code (the 'claude' command) not found. Install it (https://docs.claude.com/claude-code) and sign in: run 'claude' in a terminal, then '/login'. work-shelter opens anyway, but dwellers can't work until then." 'Red'
}

# 3. Dependencies (the first time, or when package-lock.json changes)
$Seal = 'node_modules\.sello-shelter'
$Print = (Get-FileHash package-lock.json -Algorithm SHA1).Hash.ToLower()
if (-not (Test-Path $Seal) -or (Get-Content $Seal -Raw).Trim() -ne $Print) {
  Say 'Installing dependencies (a couple of minutes the first time)...'
  & $Npm ci --no-audit --no-fund --loglevel=error; if ($LASTEXITCODE) { Fail 'Installing dependencies failed (npm ci).' }
  Set-Content $Seal $Print -NoNewline
}

# 4. CC0 art (pinned by commit)
if (-not (Test-Path 'assets\indice.json')) {
  Say 'Downloading the CC0 art (about 70 MB, the first time only)...'
  & $Node scripts/download-assets.mjs assets; if (-not $LASTEXITCODE) { & $Node scripts/download-extra.mjs assets }; if (-not $LASTEXITCODE) { & $Node scripts/index-assets.mjs | Out-Null }
  if ($LASTEXITCODE) { Fail 'Could not download the art. Check the connection and run shelter.ps1 again.' }
}

# 5. Build the interface if its code changed since the last build
& $Node -e "process.exit(require('./scripts/fingerprints.cjs').clientUpToDate() ? 0 : 1)"
if ($LASTEXITCODE) { Say 'Building work-shelter...'; & $Node scripts/fingerprints.cjs build; if ($LASTEXITCODE) { Fail 'Building the interface failed.' } }

# 6. The data folder, readable only by you (Windows ignores the server's 0600 on the token): inheritance off, you and
#    SYSTEM only
$Port = if ($env:SHELTER_PUERTO) { $env:SHELTER_PUERTO } else { '3778' }
$Data = if ($env:SHELTER_DATOS) { $env:SHELTER_DATOS } else { Join-Path $Root '.data' }
New-Item -ItemType Directory -Force -Path $Data | Out-Null
& icacls.exe $Data /inheritance:r /grant:r "$($env:USERDOMAIN)\$($env:USERNAME):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' /T /Q | Out-Null
if ($LASTEXITCODE) { Fail "Could not restrict $Data to your account (icacls)." }

function Test-Health { try { (Invoke-WebRequest "http://127.0.0.1:$Port/salud" -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { $false } }
$Server = $null
if (Test-Health) { Say "A work-shelter is already open on port ${Port}: opening another window." }
else {
  Say 'Opening the shelter...'
  if (-not $NoWindow) { $env:SHELTER_SALIR_SIN_CLIENTES = '1' }
  $Server = Start-Process $Node -ArgumentList 'server/supervisor.mjs' -WorkingDirectory $Root -WindowStyle Hidden -PassThru
  foreach ($i in 1..60) { if (Test-Health) { break }; Start-Sleep -Milliseconds 250 }
  if (-not (Test-Health)) { Fail 'The server did not start.' }
}
# this start's secret (written by the server, readable only by you) goes in the URL's fragment
foreach ($i in 1..40) { if ((Test-Path "$Data\token") -and (Get-Item "$Data\token").Length) { break }; Start-Sleep -Milliseconds 100 }
$Url = "http://127.0.0.1:$Port/#t=$((Get-Content "$Data\token" -Raw).Trim())"
Say "work-shelter running: http://127.0.0.1:$Port" 'Green'
if ($NoWindow) { Write-Host "Open: $Url"; if ($Server) { $Server.WaitForExit() }; exit 0 }
# the game's own window (Electron) if installed, else your default browser
$Electron = Join-Path $Root 'node_modules\electron\dist\electron.exe'
if (-not (Test-Path $Electron)) { & $Node node_modules/electron/install.js 2>$null | Out-Null }
if (Test-Path $Electron) { $env:SHELTER_URL = $Url; & $Electron electron/main.cjs | Out-Null }
else { Say 'Electron not found; opening work-shelter in your default browser.'; Start-Process $Url; if ($Server) { $Server.WaitForExit() } }
