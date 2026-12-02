# removes Peeps Dev: its folder, its test data and its Start Menu entries. the installed Peeps and
# everything else on the PC stay as they are.
param([Parameter(Mandatory)][string]$Root, [switch]$Yes)
. (Join-Path $PSScriptRoot 'common.ps1')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing

$title = 'Uninstall Peeps Dev'
# a message from a script without a window of its own can open behind everything else
$front = New-Object Windows.Forms.Form
$front.TopMost = $true
$testData = if ($env:PEEPS_DEV_HOME) { $env:PEEPS_DEV_HOME } else { Join-Path $env:USERPROFILE '.peeps-dev' }
if (-not $Yes) {
  $answer = [Windows.Forms.MessageBox]::Show(
    $front, "Remove Peeps Dev and everything you did in it?`n`nYour normal Peeps and its bots and threads are not touched.",
    $title, 'YesNo', 'Question', 'Button2')
  if ($answer -ne 'Yes') { exit }
}

# only ever a folder our installer made
$Root = [IO.Path]::GetFullPath($Root).TrimEnd('\')
if (-not (Test-Path (Join-Path $Root $PeepsDevMarker))) { throw "$Root is not a Peeps Dev folder." }
Set-Location $env:SystemRoot

function Remove-Folder([string]$Path) {
  if (-not (Test-Path -LiteralPath $Path)) { return $true }
  # rd removes links without following them, and copes with the long paths in node_modules
  for ($i = 0; $i -lt 5 -and (Test-Path -LiteralPath $Path); $i++) {
    & { $ErrorActionPreference = 'SilentlyContinue'; & cmd.exe /d /c "rd /s /q `"\\?\$Path`" 2>nul" | Out-Null }
    [Windows.Forms.Application]::DoEvents()
    if (Test-Path -LiteralPath $Path) { Start-Sleep -Seconds 1 }
  }
  -not (Test-Path -LiteralPath $Path)
}

$front.Text = $title
$front.ClientSize = New-Object Drawing.Size 340, 70
$front.FormBorderStyle = 'FixedDialog'
$front.ControlBox = $false
$front.StartPosition = 'CenterScreen'
$busy = New-Object Windows.Forms.Label
$busy.Text = 'Removing Peeps Dev. This takes about a minute.'
$busy.Dock = 'Fill'
$busy.TextAlign = 'MiddleCenter'
$front.Controls.Add($busy)
if (-not $Yes) { $front.Show(); $front.Refresh() }

$failed = @()
try {
  # the launcher window first. it closes the app and everything below it
  $launchers = @(Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object {
      $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.Contains("$Root\launcher\launcher.ps1")
    })
  foreach ($launcher in $launchers) {
    $process = Get-Process -Id $launcher.ProcessId -ErrorAction SilentlyContinue
    if ($process) {
      [void]$process.CloseMainWindow()
      if (-not $process.WaitForExit(25000)) { $process.Kill() }
    }
  }
  Stop-PeepsDevProcesses $Root

  # the app registers peeps-dev:// links for itself. take that back only if it is ours
  $scheme = 'HKCU:\Software\Classes\peeps-dev'
  if (Test-Path "$scheme\shell\open\command") {
    $command = [string](Get-Item "$scheme\shell\open\command").GetValue('')
    if ($command.IndexOf("$Root\", [StringComparison]::OrdinalIgnoreCase) -ge 0) { Remove-Item $scheme -Recurse -Force }
  }

  # ~/.peeps-dev goes only when Peeps Dev made it
  if (Test-Path (Join-Path $testData '.created-by-peeps-dev')) {
    $profileFolder = Join-Path $env:APPDATA 'peeps-dev'
    if (-not (Remove-Folder $profileFolder)) { $failed += $profileFolder }
    if (-not (Remove-Folder $testData)) {
      $failed += $testData
      # or the next try would take what is left for someone else's
      Write-TextFile (Join-Path $testData '.created-by-peeps-dev') ''
    }
  }
  # this script, its marker and its Start Menu entry go last, so a failed run can be repeated
  foreach ($folder in @(Get-ChildItem -LiteralPath $Root -Directory -Force | Where-Object { $_.Name -ne 'launcher' })) {
    if (-not (Remove-Folder $folder.FullName)) { $failed += $folder.FullName }
  }
  if ($failed.Count -eq 0 -and -not (Remove-Folder $Root)) { $failed += $Root }
  if ($failed.Count -eq 0) {
    $menu = Get-StartMenuFolder
    foreach ($name in 'Peeps Dev.lnk', 'Uninstall Peeps Dev.lnk') {
      $link = Join-Path $menu $name
      if (Test-Path $link) { Remove-Item $link -Force }
    }
  }
} catch {
  $failed += $_.Exception.Message
}

$front.Hide()
if (-not $Yes) {
  if ($failed.Count -eq 0) {
    [void][Windows.Forms.MessageBox]::Show($front, 'Peeps Dev has been removed.', $title, 'OK', 'Information')
  } else {
    [void][Windows.Forms.MessageBox]::Show($front, "Some files could not be removed because another program is using them. Restart your PC and run this again.`n`n$($failed -join "`n")", $title, 'OK', 'Warning')
  }
} elseif ($failed.Count -gt 0) { throw ($failed -join '; ') }
