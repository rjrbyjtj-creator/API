# REPLIC desktop helper. Fixed operations only: no request field is ever evaluated as code.
# Keep this file ASCII: Windows PowerShell 5.1 misreads non-ASCII scripts without a BOM.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$source = @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class ReplicNative {
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [StructLayout(LayoutKind.Sequential)] public struct MOUSEINPUT { public int dx; public int dy; public int mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] public struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] public struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError=true)] static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  [DllImport("user32.dll")] public static extern short GetAsyncKeyState(int vKey);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT p);
  [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr h, uint flags);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int max);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
  static void Send(INPUT input) {
    if (SendInput(1, new INPUT[] { input }, Marshal.SizeOf(typeof(INPUT))) != 1)
      throw new InvalidOperationException("Input was blocked (an elevated window or the lock screen may be active).");
  }
  public static void Mouse(uint flags, int data) {
    INPUT i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = data; Send(i);
  }
  public static void Key(ushort vk, bool up, bool extended) {
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wVk = vk;
    i.u.ki.dwFlags = (up ? 2u : 0u) | (extended ? 1u : 0u); Send(i);
  }
  public static void Unicode(char c) {
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wScan = c;
    i.u.ki.dwFlags = 4u; Send(i);
    try { } finally { i.u.ki.dwFlags = 6u; Send(i); }
  }
  public static void UnicodeUp(char c) {
    INPUT i = new INPUT(); i.type = 1; i.u.ki.wScan = c; i.u.ki.dwFlags = 6u; Send(i);
  }
}
'@
Add-Type -TypeDefinition $source
# Real pixels on scaled and mixed-DPI monitors; must run before screen metrics are read.
try { if (-not [ReplicNative]::SetProcessDpiAwarenessContext([IntPtr](-4))) { [void][ReplicNative]::SetProcessDPIAware() } }
catch { try { [void][ReplicNative]::SetProcessDPIAware() } catch {} }
try { Add-Type -AssemblyName System.Windows.Forms, System.Drawing } catch {}

function Get-WindowInfo([IntPtr]$h) {
  $title = New-Object System.Text.StringBuilder 256
  $class = New-Object System.Text.StringBuilder 256
  [void][ReplicNative]::GetWindowText($h, $title, 256)
  [void][ReplicNative]::GetClassName($h, $class, 256)
  [uint32]$procId = 0
  [void][ReplicNative]::GetWindowThreadProcessId($h, [ref]$procId)
  $name = ''
  try { $name = (Get-Process -Id $procId).ProcessName } catch {}
  return @{ handle = $h.ToInt64().ToString(); pid = [int]$procId; process = $name; title = $title.ToString(); className = $class.ToString() }
}

function Assert-Focus([string]$expected) {
  if ([ReplicNative]::GetForegroundWindow().ToInt64().ToString() -ne $expected) { throw 'Focus changed; keyboard input was not sent.' }
}

function Tap-Key([ushort]$vk) {
  [ReplicNative]::Key($vk, $false, $false)
  try { } finally { [ReplicNative]::Key($vk, $true, $false) }
}

function Get-Cursor {
  $p = New-Object ReplicNative+POINT
  if (-not [ReplicNative]::GetCursorPos([ref]$p)) { throw 'Could not read the pointer position.' }
  return $p
}

# Returns the bounds of the monitor whose top-left corner contains the point, else null.
function Get-Corner([int]$x, [int]$y) {
  foreach ($screen in [System.Windows.Forms.Screen]::AllScreens) {
    $b = $screen.Bounds
    if ($x -ge $b.X -and $x -le $b.X + 2 -and $y -ge $b.Y -and $y -le $b.Y + 2) { return $b }
  }
  return $null
}

# The user's way to stop automation without finding a window: push the pointer into a top-left corner.
function Assert-NoFailsafe {
  $p = Get-Cursor
  if ($null -ne (Get-Corner $p.X $p.Y)) { throw 'REPLIC_FAILSAFE: the pointer is in a screen corner, so automation was stopped.' }
}

function Move-To($p) {
  if ($null -eq $p) { return }
  $x = [int]$p.x; $y = [int]$p.y
  # Never park the pointer on the fail-safe corner ourselves.
  $corner = Get-Corner $x $y
  if ($null -ne $corner) { $x = $corner.X + 3; $y = $corner.Y + 3 }
  if (-not [ReplicNative]::SetCursorPos($x, $y)) { throw 'Could not move the pointer.' }
  Start-Sleep -Milliseconds 40
  $at = Get-Cursor
  if ([Math]::Abs($at.X - $x) -gt 3 -or [Math]::Abs($at.Y - $y) -gt 3) { throw 'The pointer did not reach the target, so nothing was pressed.' }
}

function Initialize-Uia { Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes, WindowsBase }

# Name, type and rectangle only. A control's value (document text, field contents) is never read.
function ConvertTo-Control($element) {
  $current = $element.Current
  $r = $current.BoundingRectangle
  if ($r.IsEmpty -or [double]::IsInfinity($r.Width) -or $r.Width -lt 2 -or $r.Height -lt 2) { return $null }
  $name = [string]$current.Name
  if ($name.Length -gt 120) { $name = $name.Substring(0, 120) }
  return @{
    role = ([string]$current.ControlType.ProgrammaticName).Replace('ControlType.', '').ToLowerInvariant()
    name = $name
    enabled = [bool]$current.IsEnabled
    password = [bool]$current.IsPassword
    x = [int]$r.X; y = [int]$r.Y; width = [int]$r.Width; height = [int]$r.Height
  }
}

# Breadth first over the front window, so a spent time budget still leaves the large, shallow controls.
function Get-Controls([int]$max, [int]$budgetMs) {
  $handle = [ReplicNative]::GetForegroundWindow()
  $found = New-Object System.Collections.ArrayList
  if ($handle -eq [IntPtr]::Zero) { return ,@() }
  $wanted = 'button', 'splitbutton', 'checkbox', 'radiobutton', 'combobox', 'edit', 'document', 'hyperlink', 'listitem', 'menuitem', 'tabitem', 'treeitem'
  $walker = [System.Windows.Automation.TreeWalker]::ControlViewWalker
  $queue = New-Object System.Collections.Queue
  $queue.Enqueue([System.Windows.Automation.AutomationElement]::FromHandle($handle))
  $clock = [System.Diagnostics.Stopwatch]::StartNew()
  $visited = 0
  while ($queue.Count -gt 0 -and $found.Count -lt $max -and $visited -lt 1500 -and $clock.ElapsedMilliseconds -lt $budgetMs) {
    $node = $queue.Dequeue()
    $visited++
    try {
      if (-not $node.Current.IsOffscreen) {
        $control = ConvertTo-Control $node
        if ($null -ne $control -and $wanted -contains $control.role) { [void]$found.Add($control) }
      }
      $child = $walker.GetFirstChild($node)
      while ($null -ne $child -and $clock.ElapsedMilliseconds -lt $budgetMs) {
        $queue.Enqueue($child)
        $child = $walker.GetNextSibling($child)
      }
    } catch {} # elements vanish while the tree is being walked
  }
  return ,@($found.ToArray())
}

function Get-Capture($r) {
  $bmp = New-Object System.Drawing.Bitmap ([int]$r.width), ([int]$r.height)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  try {
    $g.CopyFromScreen([int]$r.x, [int]$r.y, 0, 0, $bmp.Size)
    $codec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object { $_.MimeType -eq 'image/jpeg' }
    $maxDim = [double]$r.maxDim
    $quality = [int]$r.quality
    for ($try = 0; $try -lt 6; $try++) {
      $scale = [Math]::Min(1.0, $maxDim / [Math]::Max($bmp.Width, $bmp.Height))
      $w = [Math]::Max(1, [int]($bmp.Width * $scale)); $h = [Math]::Max(1, [int]($bmp.Height * $scale))
      $small = New-Object System.Drawing.Bitmap $w, $h
      $sg = [System.Drawing.Graphics]::FromImage($small)
      $stream = New-Object System.IO.MemoryStream
      $params = New-Object System.Drawing.Imaging.EncoderParameters 1
      try {
        $sg.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
        $sg.DrawImage($bmp, 0, 0, $w, $h)
        $params.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter ([System.Drawing.Imaging.Encoder]::Quality, [long]$quality)
        $small.Save($stream, $codec, $params)
        $b64 = [Convert]::ToBase64String($stream.ToArray())
      } finally { $sg.Dispose(); $small.Dispose(); $stream.Dispose(); $params.Dispose() }
      if ($b64.Length -le [int]$r.maxBytes) { return @{ base64 = $b64; width = $w; height = $h } }
      $maxDim = $maxDim * 0.8; $quality = [Math]::Max(35, $quality - 8)
    }
    throw 'Screenshot could not be reduced to the size limit.'
  } finally { $g.Dispose(); $bmp.Dispose() }
}

function Show-Confirm($r) {
  $previous = [ReplicNative]::GetForegroundWindow()
  $form = New-Object System.Windows.Forms.Form
  $form.Text = [string]$r.title
  $form.TopMost = $true
  $form.StartPosition = 'CenterScreen'
  $form.FormBorderStyle = 'FixedDialog'
  $form.MaximizeBox = $false; $form.MinimizeBox = $false
  $form.RightToLeft = 'Yes'
  $form.ClientSize = New-Object System.Drawing.Size 560, 300
  $form.Font = New-Object System.Drawing.Font 'Segoe UI', 11
  $box = New-Object System.Windows.Forms.TextBox
  $box.Multiline = $true; $box.ReadOnly = $true; $box.ScrollBars = 'Vertical'
  $box.SetBounds(16, 16, 528, 216)
  $box.Text = ([string]$r.message) -replace "`n", "`r`n"
  $box.TabStop = $false
  $yes = New-Object System.Windows.Forms.Button
  $yes.Text = [string]$r.allow; $yes.DialogResult = 'Yes'; $yes.SetBounds(16, 248, 200, 36)
  $no = New-Object System.Windows.Forms.Button
  $no.Text = [string]$r.deny; $no.DialogResult = 'No'; $no.SetBounds(344, 248, 200, 36)
  $form.Controls.AddRange(@($box, $no, $yes))
  # Enter, Escape, closing the window and the timeout all mean "no".
  $form.AcceptButton = $no; $form.CancelButton = $no
  $timer = New-Object System.Windows.Forms.Timer
  $timer.Interval = [int]$r.timeoutMs
  $timer.Add_Tick({ $form.DialogResult = 'No'; $form.Close() })
  $form.Add_Shown({ $form.Activate(); [void]$no.Focus(); $timer.Start() })
  try { $answer = $form.ShowDialog() } finally { $timer.Dispose(); $form.Dispose() }
  if ($previous -ne [IntPtr]::Zero) { [void][ReplicNative]::SetForegroundWindow($previous); Start-Sleep -Milliseconds 200 }
  return ($answer -eq [System.Windows.Forms.DialogResult]::Yes)
}

function Invoke-Op($r) {
  switch ([string]$r.op) {
    'ping' { return 'pong' }
    'monitors' {
      $i = 0
      return ,@([System.Windows.Forms.Screen]::AllScreens | ForEach-Object {
        $b = $_.Bounds
        @{ index = $i++; x = $b.X; y = $b.Y; width = $b.Width; height = $b.Height; primary = $_.Primary }
      })
    }
    'capture' { return Get-Capture $r }
    'foreground' { return Get-WindowInfo ([ReplicNative]::GetForegroundWindow()) }
    'window_at' {
      $p = New-Object ReplicNative+POINT; $p.X = [int]$r.x; $p.Y = [int]$r.y
      return Get-WindowInfo ([ReplicNative]::GetAncestor([ReplicNative]::WindowFromPoint($p), 2))
    }
    'release' {
      # Only ever lets go, and only of what is actually down, so it needs no fail-safe or focus check.
      if ($r.buttons) {
        if ([ReplicNative]::GetAsyncKeyState(1) -band 0x8000) { [ReplicNative]::Mouse(4, 0) }
        if ([ReplicNative]::GetAsyncKeyState(2) -band 0x8000) { [ReplicNative]::Mouse(16, 0) }
      }
      foreach ($k in @($r.keys)) {
        if ($null -ne $k -and ([ReplicNative]::GetAsyncKeyState($k.vk) -band 0x8000)) { [ReplicNative]::Key($k.vk, $true, $k.extended) }
      }
      foreach ($code in @($r.unicode)) { if ($null -ne $code) { [ReplicNative]::UnicodeUp([char][int]$code) } }
      return $true
    }
    'cursor' { $p = Get-Cursor; return @{ x = $p.X; y = $p.Y } }
    'control' {
      Initialize-Uia
      if ($null -ne $r.at) {
        $element = [System.Windows.Automation.AutomationElement]::FromPoint((New-Object System.Windows.Point ([double]$r.at.x), ([double]$r.at.y)))
      } else { $element = [System.Windows.Automation.AutomationElement]::FocusedElement }
      if ($null -eq $element) { return $null }
      return ConvertTo-Control $element
    }
    'controls' {
      Initialize-Uia
      $list = Get-Controls ([int]$r.max) ([int]$r.budgetMs)
      return ,@($list)
    }
    'move' { Assert-NoFailsafe; Move-To $r; return $true }
    'click' {
      Assert-NoFailsafe
      Move-To $r.at
      $down = 2; $up = 4
      if ($r.button -eq 'right') { $down = 8; $up = 16 }
      for ($i = 0; $i -lt [int]$r.count; $i++) {
        Assert-NoFailsafe
        [ReplicNative]::Mouse($down, 0)
        try { Start-Sleep -Milliseconds 60 } finally { [ReplicNative]::Mouse($up, 0) }
      }
      return $true
    }
    'drag' {
      Assert-NoFailsafe
      Move-To $r.from
      [ReplicNative]::Mouse(2, 0)
      try {
        for ($s = 1; $s -le 20; $s++) {
          Assert-NoFailsafe
          $x = $r.from.x + ($r.to.x - $r.from.x) * $s / 20
          $y = $r.from.y + ($r.to.y - $r.from.y) * $s / 20
          [void][ReplicNative]::SetCursorPos([int]$x, [int]$y)
          [ReplicNative]::Mouse(1, 0)
          Start-Sleep -Milliseconds 15
        }
      } finally { [ReplicNative]::Mouse(4, 0) }
      return $true
    }
    'scroll' {
      Assert-NoFailsafe
      Move-To $r.at
      $flag = 0x800; $sign = 1
      if ($r.direction -eq 'left' -or $r.direction -eq 'right') { $flag = 0x1000 }
      if ($r.direction -eq 'down' -or $r.direction -eq 'left') { $sign = -1 }
      for ($i = 0; $i -lt [int]$r.amount; $i++) { Assert-NoFailsafe; [ReplicNative]::Mouse($flag, 120 * $sign); Start-Sleep -Milliseconds 20 }
      return $true
    }
    'type' {
      Assert-NoFailsafe
      $n = 0
      foreach ($c in ([string]$r.text).ToCharArray()) {
        Assert-NoFailsafe
        if ($n % 32 -eq 0) { Assert-Focus $r.expected }
        if ($c -eq "`n") { Tap-Key 13 }
        elseif ($c -eq "`t") { Tap-Key 9 }
        else { [ReplicNative]::Unicode($c) }
        $n++
        Start-Sleep -Milliseconds 2
      }
      return $true
    }
    'key' {
      Assert-NoFailsafe
      Assert-Focus $r.expected
      $held = New-Object System.Collections.ArrayList
      $keyDown = $false
      try {
        foreach ($m in @($r.modifiers)) { if ($null -ne $m) { [ReplicNative]::Key($m.vk, $false, $m.extended); [void]$held.Add($m) } }
        [ReplicNative]::Key($r.key.vk, $false, $r.key.extended)
        $keyDown = $true
        [ReplicNative]::Key($r.key.vk, $true, $r.key.extended)
        $keyDown = $false
      } finally {
        # Never leave the main key or a modifier stuck down if SendInput fails partway through.
        if ($keyDown) { [ReplicNative]::Key($r.key.vk, $true, $r.key.extended) }
        for ($i = $held.Count - 1; $i -ge 0; $i--) { [ReplicNative]::Key($held[$i].vk, $true, $held[$i].extended) }
      }
      return $true
    }
    'open_url' {
      Assert-NoFailsafe
      $uri = [Uri][string]$r.url
      if (-not $uri.IsAbsoluteUri -or ($uri.Scheme -ne 'http' -and $uri.Scheme -ne 'https')) { throw 'Only http and https URLs are allowed.' }
      Start-Process -FilePath $uri.AbsoluteUri
      return $true
    }
    'confirm' { return Show-Confirm $r }
    default { throw 'Unknown operation.' }
  }
}

while ($null -ne ($line = [Console]::In.ReadLine())) {
  $id = -1
  try {
    $request = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($line)) | ConvertFrom-Json
    $id = $request.id
    $reply = @{ id = $id; ok = $true; result = (Invoke-Op $request) }
  } catch {
    $reply = @{ id = $id; ok = $false; error = $_.Exception.Message }
  }
  $json = ConvertTo-Json -InputObject $reply -Compress -Depth 6
  [Console]::Out.WriteLine('@@R ' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)))
  [Console]::Out.Flush()
}
