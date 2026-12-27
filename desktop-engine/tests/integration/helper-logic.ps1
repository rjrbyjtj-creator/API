# Runs the helper's own functions against stand-ins for the Windows types (PowerShell 7, non-Windows only).
# It checks our logic, not Windows: real UI Automation and SendInput need the Windows job.
param([Parameter(Mandatory)][string]$Script)
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
public static class ReplicNative {
  public struct POINT { public int X; public int Y; }
  public static POINT Cursor; public static bool Stuck; public static bool TripCornerOnMouse;
  public static bool GetCursorPos(out POINT p) { p = Cursor; return true; }
  public static bool SetCursorPos(int x, int y) { if (!Stuck) { Cursor.X = x; Cursor.Y = y; } return true; }
  public static IntPtr GetForegroundWindow() { return new IntPtr(1); }
  public static System.Collections.Generic.HashSet<int> Down = new System.Collections.Generic.HashSet<int>();
  public static System.Collections.Generic.List<string> Sent = new System.Collections.Generic.List<string>();
  public static short GetAsyncKeyState(int key) { return Down.Contains(key) ? short.MinValue : (short)0; }
  public static void Mouse(uint flags, int data) { Sent.Add("mouse" + flags); if (TripCornerOnMouse) { Cursor.X = 1; Cursor.Y = 1; TripCornerOnMouse = false; } }
  public static void Key(ushort vk, bool up, bool extended) { Sent.Add((up ? "up" : "down") + vk); }
  public static void UnicodeUp(char c) { Sent.Add("unicodeup" + (int)c); }
}
namespace System.Windows.Forms {
  public struct Bounds { public int X; public int Y; }
  public class Screen {
    public Bounds Bounds;
    public static Screen[] AllScreens { get { return new[] { new Screen(), new Screen { Bounds = new Bounds { X = -1920 } } }; } }
  }
}
namespace System.Windows.Automation {
  public class Rect { public double X, Y, Width = 10, Height = 10; public bool IsEmpty; }
  public class ControlType { public string ProgrammaticName; }
  public class Info { public string Name; public ControlType ControlType; public Rect BoundingRectangle = new Rect(); public bool IsEnabled = true, IsPassword, IsOffscreen; }
  public class AutomationElement {
    public Info Current = new Info(); public AutomationElement FirstChild, Next;
    public static AutomationElement Root;
    public static AutomationElement FromHandle(IntPtr h) { return Root; }
    public static AutomationElement Of(string type, string name) {
      var e = new AutomationElement(); e.Current.Name = name;
      e.Current.ControlType = new ControlType { ProgrammaticName = "ControlType." + type }; return e;
    }
  }
  public class TreeWalker {
    public static TreeWalker ControlViewWalker = new TreeWalker();
    public AutomationElement GetFirstChild(AutomationElement e) { return e.FirstChild; }
    public AutomationElement GetNextSibling(AutomationElement e) { return e.Next; }
  }
}
'@

$tokens = $null; $errors = $null
$ast = [System.Management.Automation.Language.Parser]::ParseFile($Script, [ref]$tokens, [ref]$errors)
if ($errors.Count) { throw "parse errors: $($errors[0].Message)" }
foreach ($definition in $ast.FindAll({ param($node) $node -is [System.Management.Automation.Language.FunctionDefinitionAst] }, $false)) {
  . ([scriptblock]::Create($definition.Extent.Text))
}

function Assert($condition, $what) { if (-not $condition) { throw "failed: $what" } }
function Assert-Throws([scriptblock]$block, $pattern) {
  try { & $block } catch { Assert ($_.Exception.Message -match $pattern) "message '$($_.Exception.Message)'"; return }
  throw "failed: expected an error matching $pattern"
}

# Pointer: our own moves never park on a fail-safe corner, and a move that does not land is an error.
Move-To @{ x = 500; y = 400 }
Assert ([ReplicNative]::Cursor.X -eq 500 -and [ReplicNative]::Cursor.Y -eq 400) 'move'
Move-To @{ x = 0; y = 0 };     Assert ([ReplicNative]::Cursor.X -eq 3) 'corner nudge'
Assert-NoFailsafe
Move-To @{ x = -1919; y = 1 }; Assert ([ReplicNative]::Cursor.X -eq -1917) 'second monitor corner nudge'
$p = New-Object ReplicNative+POINT; $p.X = 1; $p.Y = 1; [ReplicNative]::Cursor = $p
Assert-Throws { Assert-NoFailsafe } 'REPLIC_FAILSAFE'
# A corner stop during a drag is checked between pointer steps, and the finally block releases the button.
$safe = New-Object ReplicNative+POINT; $safe.X = 50; $safe.Y = 50; [ReplicNative]::Cursor = $safe
[ReplicNative]::Sent.Clear(); [ReplicNative]::TripCornerOnMouse = $true
$drag = [pscustomobject]@{ op = 'drag'; from = [pscustomobject]@{ x = 100; y = 100 }; to = [pscustomobject]@{ x = 200; y = 200 } }
Assert-Throws { Invoke-Op $drag } 'REPLIC_FAILSAFE'
Assert (([ReplicNative]::Sent -join ',') -eq 'mouse2,mouse4') 'drag releases after a mid-action corner stop'
[ReplicNative]::Sent.Clear(); [ReplicNative]::Cursor = (New-Object ReplicNative+POINT)
[ReplicNative]::Stuck = $true
Assert-Throws { Move-To @{ x = 700; y = 700 } } 'did not reach'

# Control tree: breadth first, skips unwanted, offscreen and empty elements, and keeps array shape.
$type = [System.Windows.Automation.AutomationElement]
$root = $type::Of('Window', 'w'); [System.Windows.Automation.AutomationElement]::Root = $root
Assert ((ConvertTo-Json -Compress -InputObject @{ r = (Get-Controls 10 1000) }) -eq '{"r":[]}') 'empty list'
$pane = $type::Of('Pane', 'p'); $save = $type::Of('Button', 'Save'); $hidden = $type::Of('Button', 'Hidden'); $flat = $type::Of('Button', 'Flat')
$secret = $type::Of('Edit', 'Password'); $secret.Current.IsPassword = $true; $hidden.Current.IsOffscreen = $true; $flat.Current.BoundingRectangle.Width = 0
$root.FirstChild = $pane; $pane.Next = $save; $save.Next = $hidden; $hidden.Next = $flat; $pane.FirstChild = $secret
$found = Get-Controls 10 1000
Assert (($found | ForEach-Object { $_.name }) -join ',' -eq 'Save,Password') 'order and filtering'
Assert ($found[1].role -eq 'edit' -and $found[1].password) 'password flag'
Assert ((ConvertTo-Json -Compress -InputObject @{ r = (Get-Controls 1 1000) }) -match '^\{"r":\[\{') 'one element stays an array'
# Release lets go only of what is actually down, so it cannot open a context menu or type by itself.
$release = [pscustomobject]@{ op = 'release'; buttons = $true; keys = @([pscustomobject]@{ vk = 17; extended = $false }, [pscustomobject]@{ vk = 67; extended = $false }) }
[void](Invoke-Op $release)
Assert ([ReplicNative]::Sent.Count -eq 0) 'nothing held, nothing sent'
[void][ReplicNative]::Down.Add(1); [void][ReplicNative]::Down.Add(17)
[void](Invoke-Op $release)
Assert (([ReplicNative]::Sent -join ',') -eq 'mouse4,up17') 'releases what is held'
[ReplicNative]::Sent.Clear()
$unicodeRelease = [pscustomobject]@{ op = 'release'; buttons = $false; keys = @(); unicode = @(65, 55357, 56832) }
[void](Invoke-Op $unicodeRelease)
Assert (([ReplicNative]::Sent -join ',') -eq 'unicodeup65,unicodeup55357,unicodeup56832') 'releases Unicode code units'
'ok'
