# gets the tools Peeps Dev needs into its own tools folder: the Node version the code asks for, and
# git when this PC has none. nothing is installed on the PC itself.
#
#   node: nodejs.org, checked against the SHA-256 list published there
#   git:  MinGit from the git-for-windows project on GitHub, checked against the hash below
param([Parameter(Mandatory)][string]$Root, [string]$NodeVersion = '', [switch]$OwnGit)
. (Join-Path $PSScriptRoot 'common.ps1')

$GitUrl = 'https://github.com/git-for-windows/git/releases/download/v2.56.1.windows.2/MinGit-2.56.1.2-64-bit.zip'
$GitHash = 'e9a9cad9be796c049d2bf709aadb728d85615011675b8e0c67548bda66f30d28'

$Tools = Join-Path $Root 'tools'
$Cache = Join-Path $Root 'cache'
$State = Join-Path $Root 'state'
New-Item -ItemType Directory -Force $Tools, $Cache, $State | Out-Null

function Get-Archive([string]$Url, [string]$Hash, [string]$Into) {
  $zip = Join-Path $Cache ([IO.Path]::GetFileName($Url))
  Invoke-WebRequest $Url -OutFile $zip -UseBasicParsing
  $actual = (Get-FileHash $zip -Algorithm SHA256).Hash
  if ($actual -ne $Hash) {
    Remove-Item $zip -Force
    throw "The download $Url does not match its published hash, so it was not used."
  }
  # unpack next to the target and rename, so a cut off unpack never looks finished
  $partial = "$Into.partial"
  if (Test-Path $partial) { Remove-Item $partial -Recurse -Force }
  New-Item -ItemType Directory -Force $partial | Out-Null
  & (Join-Path $env:SystemRoot 'System32\tar.exe') -xf $zip -C $partial
  if ($LASTEXITCODE -ne 0) { throw "Could not unpack $zip." }
  if (Test-Path $Into) { Remove-Item $Into -Recurse -Force }
  Move-Item $partial $Into
  Remove-Item $zip -Force
}

$git = (Get-Command git.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
# older ones lack sparse checkouts and reading lists from stdin
$version = if ($git) { [regex]::Match((& $git --version), '\d+\.\d+').Value } else { '' }
if (-not $version -or [version]$version -lt [version]'2.37' -or $OwnGit) {
  $gitDir = Join-Path $Tools 'git'
  $git = Join-Path $gitDir 'cmd\git.exe'
  if (-not (Test-Path $git)) { Get-Archive $GitUrl $GitHash $gitDir }
}

if (-not $NodeVersion) {
  $branch = if ($env:PEEPS_DEV_BRANCH) { $env:PEEPS_DEV_BRANCH } else { 'peeps' }
  $manifest = Invoke-RestMethod "https://raw.githubusercontent.com/AverWasTaken/t3code/$branch/package.json"
  $NodeVersion = $manifest.engines.node
}
if ($NodeVersion -notmatch '^\d+\.\d+\.\d+$') { throw "Unexpected Node version '$NodeVersion'." }
$name = "node-v$NodeVersion-win-x64"
$nodeDir = Join-Path $Tools $name
$node = Join-Path $nodeDir "$name\node.exe"
if (-not (Test-Path $node)) {
  $sums = (Invoke-WebRequest "https://nodejs.org/dist/v$NodeVersion/SHASUMS256.txt" -UseBasicParsing).Content
  $line = $sums -split "`n" | Where-Object { $_ -match "^([0-9a-f]{64})\s+$([regex]::Escape("$name.zip"))\s*$" } | Select-Object -First 1
  if (-not $line) { throw "nodejs.org lists no hash for $name.zip." }
  Get-Archive "https://nodejs.org/dist/v$NodeVersion/$name.zip" ($line -split '\s+')[0] $nodeDir
}

Write-TextFile (Join-Path $State 'tools.json') (@{ node = $node; git = $git } | ConvertTo-Json)
