# shared by the Peeps Dev scripts. runs on the Windows PowerShell 5.1 every Windows PC has.

$ErrorActionPreference = 'Stop'
# Invoke-WebRequest is ten times slower while it draws its progress bar
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$PeepsDevMarker = '.peeps-dev'

function Write-TextFile([string]$Path, [string]$Text) {
  [IO.File]::WriteAllText($Path, $Text, (New-Object Text.UTF8Encoding $false))
}

function Get-StartMenuFolder { [Environment]::GetFolderPath('Programs') }

# programs running from inside our own folder: our node, the app window, its helpers
function Get-PeepsDevProcesses([string]$Root, [int[]]$Except = @()) {
  $inside = @("$Root\app\", "$Root\tools\")
  Get-CimInstance Win32_Process | Where-Object {
    $path = $_.ExecutablePath
    $path -and ($Except -notcontains [int]$_.ProcessId) -and
      ($inside | Where-Object { $path.StartsWith($_, [StringComparison]::OrdinalIgnoreCase) })
  }
}

# closes the app window the polite way first, then ends whatever is left
function Stop-PeepsDevProcesses([string]$Root, [int[]]$Except = @()) {
  $found = @(Get-PeepsDevProcesses $Root $Except)
  if ($found.Count -eq 0) { return }
  $windows = @($found | Where-Object { $_.Name -eq 'electron.exe' } | ForEach-Object {
      Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
    } | Where-Object { $_ -and $_.MainWindowHandle -ne 0 })
  foreach ($window in $windows) { [void]$window.CloseMainWindow() }
  foreach ($window in $windows) { [void]$window.WaitForExit(8000) }
  foreach ($process in @(Get-PeepsDevProcesses $Root $Except)) {
    # the native stderr of a process that is already gone must not stop us
    & { $ErrorActionPreference = 'SilentlyContinue'; & taskkill.exe /PID $process.ProcessId /T /F 2>&1 | Out-Null }
  }
  for ($i = 0; $i -lt 20 -and @(Get-PeepsDevProcesses $Root $Except).Count -gt 0; $i++) {
    Start-Sleep -Milliseconds 250
  }
}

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
