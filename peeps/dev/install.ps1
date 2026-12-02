# installs the Peeps Dev launcher for the current Windows user and starts it. no admin rights.
#
#   irm https://raw.githubusercontent.com/AverWasTaken/t3code/peeps/peeps/dev/install.ps1 | iex
#
# it creates the folder %USERPROFILE%\peeps-dev and two Start Menu entries, and nothing else. the
# launcher then downloads the rest into that folder.
param(
  [string]$Root = (Join-Path $env:USERPROFILE 'peeps-dev'),
  [string]$Branch = 'peeps',
  [switch]$NoStart
)
& {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

  $files = @(
    'launcher.ps1', 'common.ps1', 'get-tools.ps1', 'stop.ps1', 'terminals.ps1', 'uninstall.ps1', 'web/badge.js',
    'engine/engine.ts', 'engine/app.ts', 'engine/bots.ts', 'engine/classify.ts',
    'engine/devBrand.ts', 'engine/git.ts', 'engine/history.ts', 'engine/restart.ts', 'engine/run.ts',
    'engine/versions.ts'
  )
  $from = "https://raw.githubusercontent.com/AverWasTaken/t3code/$Branch/peeps"

  if ((Test-Path $Root) -and -not (Test-Path (Join-Path $Root '.peeps-dev')) -and (Get-ChildItem $Root -Force | Select-Object -First 1)) {
    throw "The folder $Root already has something else in it. Move it away and run this again."
  }
  Write-Host 'Getting the Peeps Dev launcher...'
  $launcher = Join-Path $Root 'launcher'
  New-Item -ItemType Directory -Force (Join-Path $launcher 'engine'), (Join-Path $launcher 'web') | Out-Null
  [IO.File]::WriteAllText((Join-Path $Root '.peeps-dev'), "Made by Peeps Dev. Remove it with `"Uninstall Peeps Dev`" in the Start Menu.`r`n")
  foreach ($file in $files) {
    Invoke-WebRequest "$from/dev/$file" -OutFile (Join-Path $launcher $file) -UseBasicParsing
  }
  Invoke-WebRequest "$from/assets/peeps.ico" -OutFile (Join-Path $launcher 'peeps.ico') -UseBasicParsing

  # kept in here: a PC with the default script policy refuses to load a .ps1 file into this window
  function New-Shortcut([string]$Path, [string]$ScriptFile, [string]$Root, [string]$Icon, [string]$Description) {
    # conhost keeps Windows Terminal from opening a window of its own for a moment
    $link = (New-Object -ComObject WScript.Shell).CreateShortcut($Path)
    $link.TargetPath = Join-Path $env:SystemRoot 'System32\conhost.exe'
    $link.Arguments = "powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -WindowStyle Hidden -File `"$ScriptFile`" -Root `"$Root`""
    $link.WorkingDirectory = $env:USERPROFILE
    $link.WindowStyle = 7
    $link.IconLocation = $Icon
    $link.Description = $Description
    $link.Save()
  }

  $menu = [Environment]::GetFolderPath('Programs')
  $icon = Join-Path $launcher 'peeps.ico'
  New-Shortcut (Join-Path $menu 'Peeps Dev.lnk') (Join-Path $launcher 'launcher.ps1') $Root $icon 'The newest Peeps, for testing'
  New-Shortcut (Join-Path $menu 'Uninstall Peeps Dev.lnk') (Join-Path $launcher 'uninstall.ps1') $Root $icon 'Removes Peeps Dev and its test data'
  Write-Host 'Done. "Peeps Dev" is in your Start Menu.'
  if (-not $NoStart) { Start-Process (Join-Path $menu 'Peeps Dev.lnk') }
}
