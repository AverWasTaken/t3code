# prints how many terminals inside the app have something running in them. $Window is the process
# of the app's window.
param([Parameter(Mandatory)][int]$Window)
. (Join-Path $PSScriptRoot 'common.ps1')
$children = @{}
foreach ($process in Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name, CommandLine) {
  $parent = [int]$process.ParentProcessId
  if (-not $children.ContainsKey($parent)) { $children[$parent] = @() }
  $children[$parent] += $process
}
# an open terminal is a shell that waits for input. the ones that run a single command for a
# provider or a tool are not terminals
function Test-Terminal($process) {
  $line = [string]$process.CommandLine
  switch -Regex ($process.Name) {
    '^(pwsh|powershell)\.exe$' { return $line -match '-NoExit' }
    '^cmd\.exe$' { return $line -notmatch '\s/[cC]\b' }
    '^(bash|zsh|fish|nu)\.exe$' { return $line -notmatch '\s-l?c\b' }
    '^wsl\.exe$' { return $true }
  }
  return $false
}
$busy = 0
$seen = @{}
$todo = New-Object Collections.Queue
$todo.Enqueue($Window)
while ($todo.Count -gt 0) {
  $id = $todo.Dequeue()
  if ($seen.ContainsKey($id)) { continue }
  $seen[$id] = $true
  foreach ($child in @($children[$id])) {
    if (-not $child) { continue }
    $own = [int]$child.ProcessId
    if (Test-Terminal $child) {
      if (@($children[$own] | Where-Object { $_ -and $_.Name -ne 'conhost.exe' }).Count -gt 0) { $busy++ }
    } else { $todo.Enqueue($own) }
  }
}
Write-Output $busy
