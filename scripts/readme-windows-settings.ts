type WindowsScript = { name: string; setScript: string; testScript: string };

function declaration(name: string, script: string, pattern: RegExp): RegExpExecArray {
  const match = pattern.exec(script);
  if (match?.[1] === undefined) throw new Error(`README inventory cannot read the Windows ${name} declaration`);
  return match;
}
const literal = (name: string, script: string, pattern: RegExp) => declaration(name, script, pattern)[1];

function matches(name: string, actual: string, expected: string) {
  if (actual !== expected) throw new Error(`README inventory found conflicting Windows ${name} declarations`);
}

const onOff = (value: boolean) => value ? "オン" : "オフ";
const scriptText = (script: string) => script.split("\n")
  .map((line) => line.trimEnd())
  .filter((line) => line && !line.trimStart().startsWith("#"))
  .join("\n");

export function windowsSettings(resources: WindowsScript[]) {
  const scripts = resources.map(({ name, setScript, testScript }) => ({
    name, setScript: scriptText(setScript), testScript: scriptText(testScript),
  }));
  const unused = new Set(scripts);
  function scriptFor(marker: string): WindowsScript {
    const found = scripts.filter(({ setScript, testScript }) => setScript.includes(marker) || testScript.includes(marker));
    if (found.length !== 1) throw new Error(`README inventory expected one Windows resource for ${marker}`);
    unused.delete(found[0]);
    return found[0];
  }

  // These HKCU settings use simple reg.exe assignments and equality tests.
  const registryLines = new Map<WindowsScript, { set: string[]; test: string[] }>();
  function registryValue(path: string, name: string, type: "DWORD" | "SZ", digits: string): string {
    const script = scriptFor(`'${name}'`);
    const [setLine, setValue] = declaration(name, script.setScript, new RegExp(
      `^reg\\.exe add 'HKCU\\\\${RegExp.escape(path)}' /v '${name}' /t REG_${type} /d (${digits}) /f$`, "m",
    ));
    const quote = type === "SZ" ? "'" : "";
    const [testLine, testValue] = declaration(name, script.testScript, new RegExp(
      `^\\[Microsoft\\.Win32\\.Registry\\]::GetValue\\('HKEY_CURRENT_USER\\\\${RegExp.escape(path)}', '${name}', \\$null\\) -eq ${quote}(${digits})${quote}(?: -and)?$`, "m",
    ));
    matches(name, setValue, testValue);
    const lines = registryLines.get(script) ?? { set: [], test: [] };
    lines.set.push(setLine);
    lines.test.push(testLine);
    registryLines.set(script, lines);
    return setValue;
  }

  const explorerPath = String.raw`Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced`;
  const showHidden = registryValue(explorerPath, "Hidden", "DWORD", "[12]") === "1";
  const showExtension = registryValue(explorerPath, "HideFileExt", "DWORD", "[01]") === "0";
  const explorer = showHidden === showExtension
    ? `隠しファイルと拡張子の表示は両方${onOff(showHidden)}`
    : `隠しファイルの表示は${onOff(showHidden)}、拡張子の表示は${onOff(showExtension)}`;
  const themePath = String.raw`Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`;
  const appsDark = registryValue(themePath, "AppsUseLightTheme", "DWORD", "[01]") === "0";
  const systemDark = registryValue(themePath, "SystemUsesLightTheme", "DWORD", "[01]") === "0";
  const theme = appsDark === systemDark
    ? `ダークモードはアプリとシステムの両方で${onOff(appsDark)}`
    : `ダークモードはアプリでは${onOff(appsDark)}、システムでは${onOff(systemDark)}`;
  const keyboardPath = String.raw`Control Panel\Keyboard`;
  const delay = registryValue(keyboardPath, "KeyboardDelay", "SZ", "[0-3]");
  const speed = registryValue(keyboardPath, "KeyboardSpeed", "SZ", "[0-9]|[12][0-9]|3[01]");
  for (const [script, lines] of registryLines) {
    matches(script.name, script.setScript.split("\n").sort().join("\n"), lines.set.sort().join("\n"));
    matches(script.name, script.testScript.split("\n").sort().join("\n"), lines.test.sort().join("\n"));
  }
  const repeat = `キーリピートは${delay === "0" ? "待ち時間が最短" : `待ち時間の設定値が${delay}`}、${speed === "31" ? "速度は最速" : `速度の設定値は${speed}`}`;

  const firewall = scriptFor("NetFirewallProfile");
  const firewallFlag = literal("firewall", firewall.setScript, /^Set-NetFirewallProfile -All -Enabled (True|False)$/);
  matches("firewall", firewall.testScript, `@(Get-NetFirewallProfile | Where-Object { $_.Enabled -ne '${firewallFlag}' }).Count -eq 0`);

  const caps = scriptFor("'Scancode Map'");
  const capsMap = literal("Caps Lock", caps.setScript, /^reg\.exe add 'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Keyboard Layout' \/v 'Scancode Map' \/t REG_BINARY \/d ([\da-f]{40}) \/f$/i).toUpperCase();
  // A single mapping: zero header, count including terminator, target, source, terminator.
  const scanCode = literal("Caps Lock scancode map", capsMap, /^000000000000000002000000([\dA-F]{4})3A0000000000$/);
  const key = new Map([["1D00", "左Control"], ["1DE0", "右Control"], ["0000", "無効"]]).get(scanCode);
  if (!key) throw new Error(`README inventory has no name for Windows Caps Lock target ${scanCode}`);
  const testBytes = capsMap.replace(/(..)(?=.)/g, "$1-");
  matches("Caps Lock", caps.testScript, String.raw`$map = [Microsoft.Win32.Registry]::GetValue('HKEY_LOCAL_MACHINE\SYSTEM\CurrentControlSet\Control\Keyboard Layout', 'Scancode Map', $null)
[BitConverter]::ToString([byte[]]@($map)) -eq '${testBytes}'`);

  const taskbar = scriptFor("Win32.Taskbar");
  const taskbarFlags = literal("taskbar auto-hide", taskbar.setScript, /^\$data\.param = \[IntPtr\]([0-3])$/m);
  const autoHide = Number(taskbarFlags) & 1;
  // ABM_SETSTATE (10) and ABM_GETSTATE (4) use the ABS_AUTOHIDE bit (1).
  const taskbarSetup = `Add-Type -Namespace Win32 -Name Taskbar -MemberDefinition @'
[StructLayout(LayoutKind.Sequential)] public struct Data { public uint size; public IntPtr window; public uint message; public uint edge; public int left, top, right, bottom; public IntPtr param; }
[DllImport("shell32.dll")] public static extern UIntPtr SHAppBarMessage(uint message, ref Data data);
'@
$data = New-Object Win32.Taskbar+Data
$data.size = [Runtime.InteropServices.Marshal]::SizeOf($data)`;
  matches("taskbar setter", taskbar.setScript, `${taskbarSetup}
$data.param = [IntPtr]${taskbarFlags}
$null = [Win32.Taskbar]::SHAppBarMessage(10, [ref]$data)`);
  matches("taskbar test", taskbar.testScript, `${taskbarSetup}
([Win32.Taskbar]::SHAppBarMessage(4, [ref]$data).ToUInt64() -band 1) -eq ${autoHide}`);

  const display = scriptFor("VIDEOIDLE");
  const displayMinutes = Number(literal("display timeout", display.setScript, /powercfg \/change monitor-timeout-ac ([1-9]\d*) \}$/m));
  const displaySeconds = displayMinutes * 60;
  const videoQuery = "$values = powercfg /query SCHEME_CURRENT SUB_VIDEO VIDEOIDLE | Select-String '0x[0-9a-f]{8}$' | Select-Object -Last 2 | ForEach-Object { [Convert]::ToUInt32($_.Matches[0].Value, 16) }";
  matches("display timeout setter", display.setScript, `${videoQuery}
if ($values[0] -eq 0 -or $values[0] -gt ${displaySeconds}) { powercfg /change monitor-timeout-ac ${displayMinutes} }
if ($values[1] -eq 0 -or $values[1] -gt ${displaySeconds}) { powercfg /change monitor-timeout-dc ${displayMinutes} }`);
  matches("display timeout test", display.testScript, `${videoQuery}
@($values | Where-Object { $_ -eq 0 -or $_ -gt ${displaySeconds} }).Count -eq 0`);

  const lock = scriptFor("ScreenSaveTimeOut");
  const lockSeconds = Number(literal("lock timeout", lock.setScript, /Set-ItemProperty \$key ScreenSaveTimeOut '([1-9]\d*)' \}$/m));
  const desktopKey = String.raw`HKCU:\Control Panel\Desktop`;
  const saverExists = "$desktop.'SCRNSAVE.EXE' -and (Test-Path -LiteralPath $desktop.'SCRNSAVE.EXE' -PathType Leaf -ErrorAction SilentlyContinue)";
  matches("lock timeout setter", lock.setScript, String.raw`$key = '${desktopKey}'
$desktop = Get-ItemProperty $key
$seconds = [int]$desktop.ScreenSaveTimeOut
if ($seconds -le 0 -or $seconds -gt ${lockSeconds}) { Set-ItemProperty $key ScreenSaveTimeOut '${lockSeconds}' }
if (-not $desktop.'SCRNSAVE.EXE' -or -not (Test-Path -LiteralPath $desktop.'SCRNSAVE.EXE' -PathType Leaf -ErrorAction SilentlyContinue)) { Set-ItemProperty $key SCRNSAVE.EXE "$env:SystemRoot\System32\scrnsave.scr" }
Set-ItemProperty $key ScreenSaverIsSecure '1'
Set-ItemProperty $key ScreenSaveActive '1'`);
  matches("lock timeout test", lock.testScript, `$desktop = Get-ItemProperty '${desktopKey}'
$seconds = [int]$desktop.ScreenSaveTimeOut
$desktop.ScreenSaveActive -eq '1' -and $desktop.ScreenSaverIsSecure -eq '1' -and $seconds -gt 0 -and $seconds -le ${lockSeconds} -and
  ${saverExists}`);
  const lockDuration = lockSeconds % 60 === 0 ? `${lockSeconds / 60}分` : `${lockSeconds}秒`;

  if (unused.size) {
    const names = [...unused].map(({ name }) => name).join(", ");
    throw new Error(`README inventory has undocumented Windows DSC resources: ${names}`);
  }

  return {
    explorer,
    lines: [
      `- Windows · ${explorer}。${theme}。${repeat}。全ネットワークのファイアウォールは${onOff(firewallFlag === "True")}。`,
      `- Windows · Caps Lockは${key}。タスクバーの自動非表示は${onOff(autoHide === 1)}。画面オフまで最長${displayMinutes}分、スクリーンセーバーによるロックまで最長${lockDuration}。`,
    ],
  };
}
