# the Peeps Dev window. it starts the engine (engine/engine.ts), shows what the engine reports in
# state\status.json and passes button presses on. closing it stops everything.
param([Parameter(Mandatory)][string]$Root)
. (Join-Path $PSScriptRoot 'common.ps1')
Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace PeepsDev -Name Native -MemberDefinition @'
[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
[DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr window);
[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr window, int how);
[DllImport("user32.dll")] public static extern bool IsIconic(System.IntPtr window);
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr window, out uint process);
[StructLayout(LayoutKind.Sequential)] struct LastInput { public uint Size; public uint Time; }
[DllImport("user32.dll")] static extern bool GetLastInputInfo(ref LastInput info);
// milliseconds since anyone touched the mouse or keyboard
public static uint IdleMs() {
  LastInput info = new LastInput();
  info.Size = 8;
  return GetLastInputInfo(ref info) ? unchecked((uint)System.Environment.TickCount - info.Time) : 0;
}
public static int ForegroundProcess() {
  uint process;
  GetWindowThreadProcessId(GetForegroundWindow(), out process);
  return (int)process;
}
[DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern System.IntPtr FindWindow(string className, string title);
[DllImport("shell32.dll", CharSet = CharSet.Unicode)] public static extern int SetCurrentProcessExplicitAppUserModelID(string id);
'@
[void][PeepsDev.Native]::SetProcessDPIAware()
# its own taskbar button with the Peeps icon instead of PowerShell's
[void][PeepsDev.Native]::SetCurrentProcessExplicitAppUserModelID('io.github.averwastaken.peeps.dev.launcher')
[Windows.Forms.Application]::EnableVisualStyles()

$Title = 'Peeps Dev launcher'
$Root = [IO.Path]::GetFullPath($Root).TrimEnd('\')
$StatusFile = Join-Path $Root 'state\status.json'
$ToolsFile = Join-Path $Root 'state\tools.json'
$LogFolder = Join-Path $Root 'logs'
New-Item -ItemType Directory -Force (Join-Path $Root 'state'), $LogFolder | Out-Null

$mutex = New-Object Threading.Mutex $false, ('Local\PeepsDev-' + ($Root.ToLowerInvariant() -replace '[^a-z0-9]', '_'))
$mine = try { $mutex.WaitOne(0) } catch [Threading.AbandonedMutexException] { $true }
if (-not $mine) {
  # already open: bring that window to the front instead
  $other = [PeepsDev.Native]::FindWindow($null, $Title)
  if ($other -ne [IntPtr]::Zero) {
    [void][PeepsDev.Native]::ShowWindow($other, 9)
    [void][PeepsDev.Native]::SetForegroundWindow($other)
  }
  exit
}

# ---- the window

$dpi = [Drawing.Graphics]::FromHwnd([IntPtr]::Zero).DpiX / 96
function Px([double]$n) { [int][Math]::Round($n * $dpi) }
function New-Label([int]$x, [int]$y, [int]$w, [int]$h, [double]$size, [string]$style = 'Regular') {
  $label = New-Object Windows.Forms.Label
  $label.SetBounds((Px $x), (Px $y), (Px $w), (Px $h))
  $label.Font = New-Object Drawing.Font 'Segoe UI', $size, ([Drawing.FontStyle]$style)
  # a branch name with & in it is text, not a shortcut key
  $label.UseMnemonic = $false
  $label.AutoEllipsis = $true
  $form.Controls.Add($label)
  $label
}
function New-Button([string]$text, [int]$x, [int]$y, [int]$w, [scriptblock]$onClick) {
  $button = New-Object Windows.Forms.Button
  $button.Text = $text
  $button.SetBounds((Px $x), (Px $y), (Px $w), (Px 32))
  $button.Add_Click($onClick)
  $form.Controls.Add($button)
  $button
}

$icon = New-Object Drawing.Icon (Join-Path $PSScriptRoot 'peeps.ico')
$form = New-Object Windows.Forms.Form
$form.Text = $Title
$form.Icon = $icon
$form.Font = New-Object Drawing.Font 'Segoe UI', 9
$form.BackColor = [Drawing.Color]::White
$form.ClientSize = New-Object Drawing.Size (Px 480), (Px 396)
$form.FormBorderStyle = 'FixedSingle'
$form.MaximizeBox = $false
$form.StartPosition = 'CenterScreen'

$grey = [Drawing.Color]::FromArgb(96, 96, 96)
$headline = New-Label 20 16 440 30 14 'Bold'
$bar = New-Object Windows.Forms.ProgressBar
$bar.SetBounds((Px 20), (Px 52), (Px 440), (Px 8))
$bar.Style = 'Marquee'
$form.Controls.Add($bar)
$stepText = New-Label 20 64 440 18 9
$stepText.ForeColor = $grey
$versionTitle = New-Label 20 92 440 20 10 'Bold'
$versionText = New-Label 20 112 440 38 9
$versionText.ForeColor = $grey
$noticeBox = New-Label 20 156 440 62 9
$noticeBox.BackColor = [Drawing.Color]::FromArgb(245, 243, 255)
$noticeBox.Padding = New-Object Windows.Forms.Padding (Px 8)
$noticeBox.Visible = $false

# one line below the notice: how it closed last time, or the update that is waiting
$lastText = New-Label 20 230 440 32 9
$lastText.ForeColor = $grey
$updateText = New-Label 20 226 226 36 9
$updateText.TextAlign = 'MiddleLeft'
$nowButton = New-Button 'Restart now' 252 228 110 { Send-Command @{ cmd = 'restartNow' } }
$laterButton = New-Button 'Later' 370 228 90 { Send-Command @{ cmd = 'later' } }
$updateText.Visible = $nowButton.Visible = $laterButton.Visible = $false

$openButton = New-Button 'Open' 20 270 100 { Invoke-Open }
$tryButton = New-Button 'Try a fix...' 130 270 160 { Show-Versions }
$latestButton = New-Button 'Back to latest' 300 270 160 { Send-Command @{ cmd = 'switch'; branch = $script:baseBranch } }
$botsButton = New-Button 'Copy my bots into Peeps Dev' 20 310 270 { Send-Command @{ cmd = 'copyBots' } }
$logButton = New-Button 'Show details' 300 310 160 { Show-Details }
$footer = New-Label 20 354 440 34 8.5
$footer.ForeColor = $grey
$footer.Text = "Updates itself while it is open. Closing this window, or the app, stops Peeps Dev. Your normal Peeps is never touched."

$tray = New-Object Windows.Forms.NotifyIcon
$tray.Icon = $icon
$tray.Text = 'Peeps Dev'
$tray.Visible = $true
$tray.Add_MouseClick({ $form.WindowState = 'Normal'; $form.Activate() })

$baseBranch = if ($env:PEEPS_DEV_BRANCH) { $env:PEEPS_DEV_BRANCH } else { 'peeps' }
$engine = $null
$engineErrors = $null
$getTools = $null
$status = $null
$statusStamp = [DateTime]::MinValue
$seenNotice = 0
$seenVersions = 0
$seenPhase = ''
$seenUpdate = ''
$lastUsed = [DateTime]::UtcNow
$lastReport = [DateTime]::MinValue
$wasUsing = $false
$reopenMinimized = $false
$openFrom = [DateTime]::MinValue
$wantsVersions = $false
$minimizedOnce = $false
$closing = $false
$closeBy = [DateTime]::MaxValue
$done = $false
$stuck = ''

function Read-Json([string]$path) {
  try { [IO.File]::ReadAllText($path, [Text.Encoding]::UTF8) | ConvertFrom-Json } catch { $null }
}

function Start-Hidden([string]$file, [string]$arguments, [bool]$withInput) {
  $info = New-Object Diagnostics.ProcessStartInfo $file, $arguments
  $info.UseShellExecute = $false
  $info.CreateNoWindow = $true
  $info.WorkingDirectory = $Root
  $info.RedirectStandardInput = $withInput
  $info.RedirectStandardError = $true
  [Diagnostics.Process]::Start($info)
}

function Start-GetTools {
  $script:stuck = ''
  $script:getTools = Start-Hidden 'powershell.exe' "-NoProfile -ExecutionPolicy RemoteSigned -File `"$PSScriptRoot\get-tools.ps1`" -Root `"$Root`"" $false
  $script:engineErrors = $getTools.StandardError.ReadToEndAsync()
}

function Start-Engine {
  $script:stuck = ''
  Remove-Item $StatusFile -ErrorAction SilentlyContinue
  $script:status = $null
  $script:statusStamp = [DateTime]::MinValue
  $script:seenNotice = 0
  $script:seenVersions = 0
  $tools = Read-Json $ToolsFile
  $script:engine = Start-Hidden $tools.node "`"$PSScriptRoot\engine\engine.ts`" --root `"$Root`"" $true
  $script:engineErrors = $engine.StandardError.ReadToEndAsync()
}

function Start-Everything {
  $tools = Read-Json $ToolsFile
  if ($tools -and (Test-Path $tools.node)) { Start-Engine } else { Start-GetTools }
}

function Send-Command($command) {
  if (-not $engine -or $engine.HasExited) { return }
  try {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($command | ConvertTo-Json -Compress) + "`n")
    $engine.StandardInput.BaseStream.Write($bytes, 0, $bytes.Length)
    $engine.StandardInput.BaseStream.Flush()
  } catch { }
}

# says how long the app's window has not been used: no key or mouse while it is in front, and the
# moment it stops being in front counts as use. the engine never restarts an app that is in use
function Send-Activity {
  $using = [bool]($status -and $status.windowPid -and [PeepsDev.Native]::ForegroundProcess() -eq $status.windowPid)
  $now = [DateTime]::UtcNow
  if ($using) {
    $used = $now.AddMilliseconds(-[double][PeepsDev.Native]::IdleMs())
    if ($used -gt $lastUsed) { $script:lastUsed = $used }
  } elseif ($wasUsing) { $script:lastUsed = $now }
  $script:wasUsing = $using
  # during the countdown the engine has to hear about use right away
  $every = if ($status -and $status.update -eq 'countdown') { 0.2 } else { 2 }
  if (($now - $lastReport).TotalSeconds -lt $every) { return }
  $script:lastReport = $now
  Send-Command @{ cmd = 'activity'; unusedMs = [long]($now - $lastUsed).TotalMilliseconds }
}

function Get-AppWindow {
  if (-not $status -or -not $status.windowPid) { return [IntPtr]::Zero }
  $process = Get-Process -Id $status.windowPid -ErrorAction SilentlyContinue
  if ($process) { $process.MainWindowHandle } else { [IntPtr]::Zero }
}

function Invoke-Open {
  if (($engine -and -not $engine.HasExited)) {
    if ($status -and $status.phase -eq 'running') { [void](Show-App) } else { Send-Command @{ cmd = 'open' } }
  } elseif (-not $getTools -or $getTools.HasExited) { Start-Everything }
}

function Show-App {
  $window = Get-PeepsDevProcesses $Root | Where-Object { $_.Name -eq 'electron.exe' } | ForEach-Object {
    Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue
  } | Where-Object { $_ -and $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if (-not $window) { return }
  if ([PeepsDev.Native]::SetForegroundWindow($window.MainWindowHandle)) { [void][PeepsDev.Native]::ShowWindow($window.MainWindowHandle, 9) }
}

function Show-Details {
  # "see log" after a crash means the logs of the run before this one
  if ($status -and $status.lastLogs -and (Test-Path $status.lastLogs)) {
    Start-Process explorer.exe "`"$($status.lastLogs)`""
    return
  }
  $file = Join-Path $LogFolder 'engine.log'
  if (Test-Path $file) { Start-Process notepad.exe "`"$file`"" }
}

function Show-Versions {
  $script:wantsVersions = $true
  $tryButton.Enabled = $false
  $tryButton.Text = 'Looking...'
  Send-Command @{ cmd = 'versions' }
}

function Show-VersionDialog($versions) {
  $dialog = New-Object Windows.Forms.Form
  $dialog.Text = 'Which version do you want to try?'
  $dialog.Icon = $icon
  $dialog.Font = $form.Font
  $dialog.ClientSize = New-Object Drawing.Size (Px 620), (Px 340)
  $dialog.FormBorderStyle = 'FixedDialog'
  $dialog.MaximizeBox = $false
  $dialog.MinimizeBox = $false
  $dialog.StartPosition = 'CenterParent'
  $list = New-Object Windows.Forms.ListView
  $list.SetBounds((Px 16), (Px 16), (Px 588), (Px 262))
  $list.View = 'Details'
  $list.FullRowSelect = $true
  $list.MultiSelect = $false
  $list.HideSelection = $false
  $list.ShowItemToolTips = $true
  $list.HeaderStyle = 'None'
  [void]$list.Columns.Add('', (Px 320))
  [void]$list.Columns.Add('', (Px 242))
  foreach ($version in $versions) {
    $item = New-Object Windows.Forms.ListViewItem ([string]$version.label)
    [void]$item.SubItems.Add([string]$version.detail)
    $item.ToolTipText = "$($version.label)`n$($version.detail)"
    $item.Tag = [string]$version.branch
    if ($version.branch -eq $status.branch) { $item.Selected = $true; $item.Font = New-Object Drawing.Font $form.Font, 'Bold' }
    [void]$list.Items.Add($item)
  }
  $switch = New-Object Windows.Forms.Button
  $switch.Text = 'Switch to this'
  $switch.SetBounds((Px 344), (Px 292), (Px 140), (Px 32))
  $switch.DialogResult = 'OK'
  $cancel = New-Object Windows.Forms.Button
  $cancel.Text = 'Cancel'
  $cancel.SetBounds((Px 494), (Px 292), (Px 110), (Px 32))
  $cancel.DialogResult = 'Cancel'
  $dialog.Controls.AddRange(@($list, $switch, $cancel))
  $dialog.AcceptButton = $switch
  $dialog.CancelButton = $cancel
  $list.Add_DoubleClick({ $dialog.DialogResult = 'OK' })
  if ($versions.Count -le 1) {
    $none = New-Object Windows.Forms.Label
    $none.Text = 'There are no fixes to try right now.'
    $none.ForeColor = $grey
    $none.SetBounds((Px 16), (Px 298), (Px 320), (Px 24))
    $dialog.Controls.Add($none)
  }
  $answer = $dialog.ShowDialog($form)
  $chosen = if ($list.SelectedItems.Count -gt 0) { $list.SelectedItems[0].Tag } else { $null }
  $dialog.Dispose()
  if ($answer -eq 'OK' -and $chosen -and $chosen -ne $status.branch) { Send-Command @{ cmd = 'switch'; branch = $chosen } }
}

# it may sit minimized, and "the app is gone" must not be a secret. but it never takes the keyboard:
# whoever is typing would press "Open again" without knowing
function Show-Problem {
  [void][PeepsDev.Native]::ShowWindow($form.Handle, 4)
  $script:openFrom = [DateTime]::UtcNow.AddSeconds(2)
}

function Show-Balloon([string]$text, [bool]$problem) {
  $kind = if ($problem) { 'Warning' } else { 'Info' }
  $tray.ShowBalloonTip(6000, 'Peeps Dev', $text, $kind)
}

function Update-Window {
  $busy = $true
  $head = 'Starting up'
  $step = ''
  if ($stuck) { $head = 'Peeps Dev is not open'; $busy = $false }
  elseif ($getTools -and -not $getTools.HasExited) { $head = 'Getting ready'; $step = 'Getting the tools it needs (only this once)' }
  elseif ($status) {
    $head = switch ($status.phase) {
      'setup' { 'Setting up Peeps Dev' }
      'starting' { 'Opening Peeps Dev' }
      'running' { 'Peeps Dev is running' }
      'updating' { 'Updating' }
      'stopped' { 'Closing' }
      'closed' { 'Closing' }
      default { 'Peeps Dev is not open' }
    }
    $busy = $status.phase -notin 'running', 'failed'
    $step = if ($status.phase -in 'running', 'failed') { '' }
      elseif ($status.steps -gt 0) { "Step $($status.step) of $($status.steps): $($status.headline)" }
      else { $status.headline }
    if ($status.label) {
      $versionTitle.Text = if ($status.latest) { 'Latest (automatic)' } elseif ($status.title) { "Trying a fix: $($status.title)" } else { "Trying a branch: $($status.branch)" }
      $versionText.Text = "$($status.branch), version $($status.commit), $($status.changed)`n$($status.subject)"
    }
    if ($status.notice) {
      $noticeBox.Text = $status.notice
      $noticeBox.BackColor = if ($status.noticeLevel -eq 'problem') { [Drawing.Color]::FromArgb(255, 243, 224) } else { [Drawing.Color]::FromArgb(245, 243, 255) }
      $noticeBox.Visible = $true
    }
  }
  $update = if ($status -and $status.phase -eq 'running' -and -not $closing -and -not $stuck) { $status.update } else { '' }
  if ($update) {
    $updateText.Text = if ($update -eq 'restarting') { 'Restarting with the new version...' }
      elseif ($update -eq 'countdown') {
        $left = [Math]::Max(0, [Math]::Ceiling(($status.restartAt - [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()) / 1000))
        "Restarting for an update in $left seconds."
      }
      elseif ($status.working) { 'A new version is ready. Restarting now stops what is running.' }
      else { 'A new version is ready.' }
    $laterButton.Text = if ($update -eq 'countdown') { 'Cancel' } else { 'Later' }
    $nowButton.Enabled = $update -ne 'restarting'
    $laterButton.Enabled = $update -in 'ready', 'countdown'
  }
  if ($updateText.Visible -ne [bool]$update) {
    $updateText.Visible = $nowButton.Visible = $laterButton.Visible = [bool]$update
    $lastText.Visible = -not $update
  }
  $lastLine = if ($status -and $status.lastTime) { $status.lastTime } else { '' }
  if ($lastText.Text -ne $lastLine) { $lastText.Text = $lastLine }
  if ($closing) { $head = 'Closing'; $busy = $true; $step = '' }
  if ($stuck) {
    $noticeBox.Text = $stuck
    $noticeBox.BackColor = [Drawing.Color]::FromArgb(255, 243, 224)
    $noticeBox.Visible = $true
  }
  if ($headline.Text -ne $head) { $headline.Text = $head }
  if ($stepText.Text -ne $step) { $stepText.Text = $step }
  if ($bar.Visible -ne $busy) { $bar.Visible = $busy }
  $running = -not $closing -and $status -and $status.phase -eq 'running' -and -not $stuck
  $down = -not $closing -and ($stuck -or ($status -and $status.phase -eq 'failed'))
  $openButton.Enabled = [bool](($running -or $down) -and [DateTime]::UtcNow -gt $openFrom)
  $openText = if ($down) { 'Open again' } else { 'Open' }
  if ($openButton.Text -ne $openText) { $openButton.Text = $openText }
  $tryButton.Enabled = [bool]($running -and -not $wantsVersions)
  $latestButton.Enabled = [bool](($running -or $down) -and -not $stuck -and $status -and -not $status.latest)
  $botsButton.Enabled = [bool]($running -and $status.canCopyBots)
}

$timer = New-Object Windows.Forms.Timer
$timer.Interval = 300
$timer.Add_Tick({
    try {
      if ($getTools -and $getTools.HasExited) {
        $code = $getTools.ExitCode
        $script:getTools = $null
        if ($code -eq 0) { Start-Engine }
        else {
          Write-TextFile (Join-Path $LogFolder 'engine.log') $engineErrors.Result
          $script:stuck = 'Could not download the tools. Check your internet connection, then press "Open again".'
        }
      }
      if (Test-Path $StatusFile) {
        $stamp = [IO.File]::GetLastWriteTimeUtc($StatusFile)
        if ($stamp -ne $statusStamp) {
          $read = Read-Json $StatusFile
          if ($read) { $script:status = $read; $script:statusStamp = $stamp }
        }
      }
      if ($status) {
        if ($status.noticeId -gt $seenNotice) {
          $script:seenNotice = $status.noticeId
          if ($status.popup) { Show-Balloon $status.notice ($status.noticeLevel -eq 'problem') }
        }
        if ($status.phase -ne $seenPhase) {
          $script:seenPhase = $status.phase
          if ($status.phase -eq 'failed') {
            Show-Problem
          }
          if ($status.phase -eq 'running' -and -not $minimizedOnce) {
            $script:minimizedOnce = $true
            $form.WindowState = 'Minimized'
          }
        }
        if ($status.update -ne $seenUpdate) {
          if ($status.update -eq 'countdown') {
            Show-Balloon 'Peeps Dev will restart in 30 seconds to update. Use the app or open the launcher to stop it.' $false
          }
          if ($status.update -in 'countdown', 'restarting') {
            $window = Get-AppWindow
            if ($window -ne [IntPtr]::Zero) { $script:reopenMinimized = [PeepsDev.Native]::IsIconic($window) }
          } elseif ($status.update) { $script:reopenMinimized = $false }
          $script:seenUpdate = $status.update
        }
        if ($reopenMinimized -and $status.phase -eq 'running' -and $status.update -eq '') {
          $window = Get-AppWindow
          if ($window -ne [IntPtr]::Zero) {
            $script:reopenMinimized = $false
            # 7: minimized, without taking the keyboard from whatever is in front
            [void][PeepsDev.Native]::ShowWindow($window, 7)
          }
        }
        if ($status.versionsId -gt $seenVersions) {
          $script:seenVersions = $status.versionsId
          if ($wantsVersions) {
            $script:wantsVersions = $false
            $tryButton.Text = 'Try a fix...'
            $timer.Stop()
            try { Show-VersionDialog @($status.versions) } finally {
              # nobody looked at the app meanwhile, so it counts as used
              $script:lastUsed = [DateTime]::UtcNow
              $timer.Start()
            }
          }
        }
      }
      if ($engine -and $engine.HasExited) {
        $clean = $closing -or ($status -and $status.phase -eq 'closed')
        $code = $engine.ExitCode
        $script:engine = $null
        # whatever the engine could not close itself
        Stop-PeepsDevProcesses $Root
        if ($clean) { $script:done = $true; $form.Close(); return }
        [IO.File]::AppendAllText((Join-Path $LogFolder 'engine.log'), "$($engineErrors.Result)`r`nthe engine stopped, exit code $code`r`n")
        $script:wantsVersions = $false
        $tryButton.Text = 'Try a fix...'
        $script:stuck = "A part of Peeps Dev stopped unexpectedly. Press `"Open again`" to start it."
        Show-Problem
        Show-Balloon $stuck $true
      }
      if ($closing -and ((-not $engine -and -not $getTools) -or [DateTime]::Now -gt $closeBy)) {
        if ($engine) { & { $ErrorActionPreference = 'SilentlyContinue'; $engine.Kill() } }
        if ($getTools) { & { $ErrorActionPreference = 'SilentlyContinue'; & taskkill.exe /PID $getTools.Id /T /F 2>&1 | Out-Null } }
        Stop-PeepsDevProcesses $Root
        $script:done = $true
        $form.Close()
        return
      }
      Send-Activity
      Update-Window
    } catch {
      [IO.File]::AppendAllText((Join-Path $LogFolder 'launcher.log'), "$([DateTime]::Now) $($_ | Out-String)`r`n")
    }
  })

$form.Add_FormClosing({
    param($sender, $event)
    if ($script:done) { return }
    # never hold up a shutdown or sign-out. the engine sees this window go and stops by itself
    # Windows only asks here, another program may still say no, so nothing is closed yet
    if ($event.CloseReason -eq 'WindowsShutDown') {
      Send-Command @{ cmd = 'windowsCloses' }
      return
    }
    # the engine closes the app first. the timer closes this window once it has
    $event.Cancel = $true
    if ($script:closing) { return }
    $script:closing = $true
    $script:closeBy = [DateTime]::Now.AddSeconds($(if ($getTools) { 0 } else { 45 }))
    Send-Command @{ cmd = 'quit' }
  })
$form.Add_Shown({ Start-Everything; $timer.Start() })
# not ShowDialog: a dialog closes when Windows only asks whether it may shut down
try { [Windows.Forms.Application]::Run($form) } finally {
  $timer.Stop()
  $tray.Visible = $false
  $tray.Dispose()
  $mutex.ReleaseMutex()
}
