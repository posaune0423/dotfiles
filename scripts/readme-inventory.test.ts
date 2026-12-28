import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const root = new URL("../", import.meta.url);
const fixture = mkdtempSync(join(tmpdir(), "readme-inventory-"));
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const write = (path: string, content: string) => writeFileSync(join(fixture, path), content);

beforeAll(() => {
  for (const path of [
    "README.md",
    ".config/ghostty/config",
    ".config/homebrew/Brewfile",
    ".config/karabiner/karabiner.json",
    ".config/macos/app-shortcuts.toml",
    ".config/macos/defaults.conf",
    ".config/macos/network/active-profile",
    ".config/mise/config.toml",
    ".config/nvim/lua/config/options.lua",
    ".config/raycast/defaults.conf",
    ".vscode/settings.json",
    "nix/apps.nix",
    "nix/linux-tools.nix",
    "nix/login-apps.nix",
    "nix/modules/agent-launchers.nix",
    "nix/modules/darwin/default.nix",
    "nix/modules/darwin/defaults.nix",
    "nix/modules/darwin/idle.nix",
    "nix/modules/darwin/system.nix",
    "nix/modules/home/darwin/chrome.nix",
    "nix/modules/home/programs/vscode.nix",
    "nix/modules/home/programs/wezterm.nix",
    "nix/modules/nixos/default.nix",
    "nix/packages/apps.json",
    "nix/packages/seeds.json",
    "nix/tools.nix",
    "scripts/macos-app-shortcut-workflow.ts",
    "scripts/readme-inventory.ts",
    "scripts/readme-windows-settings.ts",
    "scripts/start-files.ts",
    "start/windows.ps1",
    "start/windows.winget",
  ]) {
    const destination = join(fixture, path);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(new URL(path, root), destination);
  }
});

afterAll(() => rmSync(fixture, { recursive: true, force: true }));

const run = (...args: string[]) => Bun.spawnSync([
  process.execPath, "--no-env-file", "--no-install", "scripts/readme-inventory.ts", ...args,
], { cwd: fixture });
const fixtureReadme = () => readFileSync(join(fixture, "README.md"), "utf8");

test("the unmodified declarations match the checked-in README", () => {
  const check = run();
  expect(check.stderr.toString()).toBe("");
  expect(check.exitCode).toBe(0);
});

const cases = [
  {
    name: "Finder hidden files",
    path: "nix/modules/darwin/defaults.nix",
    line: "      AppleShowAllFiles = true;",
    changed: "      AppleShowAllFiles = false;",
    unreadable: "      AppleShowAllFiles = lib.mkIf config.programs.fish.enable true;",
    output: "Finderの隠しファイル表示はオフ",
  },
  {
    name: "winget source",
    path: "start/windows.winget",
    line: "    properties: { id: Google.Chrome, source: winget }",
    changed: "    properties: { id: Google.Chrome, source: msstore }",
    unreadable: "    properties: { id: Google.Chrome, source: { name: winget } }",
    output: "WindowsパッケージID(配布元`msstore`) · `Google.Chrome`",
  },
  {
    name: "Windows firewall",
    path: "start/windows.winget",
    line: "        Set-NetFirewallProfile -All -Enabled True",
    changed: "        Set-NetFirewallProfile -All -Enabled False",
    unreadable: "        Set-NetFirewallProfile -All -Enabled $Enabled",
    adjustTest: (text: string) => text.replace(".Enabled -ne 'True'", ".Enabled -ne 'False'"),
    output: "全ネットワークのファイアウォールはオフ",
  },
  {
    name: "NixOS SSH",
    path: "nix/modules/nixos/default.nix",
    line: "  services.openssh.enable = lib.mkDefault false;",
    changed: "  services.openssh.enable = lib.mkDefault true;",
    unreadable: "  services.openssh.enable = lib.mkIf cfg.hasDesktop true;",
    output: "SSH受け付けの既定値はオン",
  },
  {
    name: "selected Karabiner rule",
    path: ".config/karabiner/karabiner.json",
    line: '"description": "Tap CMD to toggle Kana/Eisuu",',
    changed: '"description": "Toggle Kana/Eisuu with Command",',
    unreadable: '"description": ["Tap CMD to toggle Kana/Eisuu"],',
    output: "Karabiner · `Toggle Kana/Eisuu with Command`",
  },
  {
    name: "Windows Caps Lock mapping",
    path: "start/windows.winget",
    line: "/d 0000000000000000020000001D003A0000000000 /f",
    changed: "/d 0000000000000000020000001DE03A0000000000 /f",
    unreadable: "/d $CapsLockMapping /f",
    adjustTest: (text: string) => text.replace("-1D-00-3A-00-", "-1D-E0-3A-00-"),
    output: "Caps Lockは右Control",
  },
  {
    name: "Windows taskbar auto-hide",
    path: "start/windows.winget",
    line: "        $data.param = [IntPtr]1",
    changed: "        $data.param = [IntPtr]0",
    unreadable: "        $data.param = [IntPtr]$AutoHide",
    adjustTest: (text: string) => text.replace(".ToUInt64() -band 1) -eq 1", ".ToUInt64() -band 1) -eq 0"),
    output: "タスクバーの自動非表示はオフ",
  },
  {
    name: "Windows display timeout",
    path: "start/windows.winget",
    line: "        if ($values[0] -eq 0 -or $values[0] -gt 1800) { powercfg /change monitor-timeout-ac 30 }",
    changed: "        if ($values[0] -eq 0 -or $values[0] -gt 2400) { powercfg /change monitor-timeout-ac 40 }",
    unreadable: "        if ($values[0] -eq 0 -or $values[0] -gt 1800) { powercfg /change monitor-timeout-ac $Minutes }",
    adjustTest: (text: string) => text.replaceAll("-gt 1800", "-gt 2400").replace("monitor-timeout-dc 30", "monitor-timeout-dc 40"),
    output: "画面オフまで最長40分",
  },
  {
    name: "Windows lock timeout",
    path: "start/windows.winget",
    line: "        if ($seconds -le 0 -or $seconds -gt 1200) { Set-ItemProperty $key ScreenSaveTimeOut '1200' }",
    changed: "        if ($seconds -le 0 -or $seconds -gt 900) { Set-ItemProperty $key ScreenSaveTimeOut '900' }",
    unreadable: "        if ($seconds -le 0 -or $seconds -gt 1200) { Set-ItemProperty $key ScreenSaveTimeOut $Seconds }",
    adjustTest: (text: string) => text.replace("$seconds -le 1200 -and", "$seconds -le 900 -and"),
    output: "ロックまで最長15分",
  },
  {
    name: "Windows dark mode",
    path: "start/windows.winget",
    line: "'AppsUseLightTheme' /t REG_DWORD /d 0 /f",
    changed: "'AppsUseLightTheme' /t REG_DWORD /d 1 /f",
    unreadable: "'AppsUseLightTheme' /t REG_DWORD /d $LightTheme /f",
    adjustTest: (text: string) => text.replace("'AppsUseLightTheme', $null) -eq 0", "'AppsUseLightTheme', $null) -eq 1"),
    output: "ダークモードはアプリではオフ、システムではオン",
  },
  {
    name: "Windows keyboard repeat",
    path: "start/windows.winget",
    line: "'KeyboardDelay' /t REG_SZ /d 0 /f",
    changed: "'KeyboardDelay' /t REG_SZ /d 1 /f",
    unreadable: "'KeyboardDelay' /t REG_SZ /d $Delay /f",
    adjustTest: (text: string) => text
      .replace("'KeyboardDelay', $null) -eq '0'", "'KeyboardDelay', $null) -eq '1'")
      .replace("'KeyboardSpeed', $null) -eq '31'", "'KeyboardSpeed', $null) -eq '24'")
      .replace("'KeyboardSpeed' /t REG_SZ /d 31 /f", "'KeyboardSpeed' /t REG_SZ /d 24 /f"),
    output: "キーリピートは待ち時間の設定値が1、速度の設定値は24",
  },
];

for (const { name, path, line, changed, unreadable, adjustTest, output } of cases) {
  const original = read(path);

  test(`${name}: a changed declaration makes README stale and regeneration reads the new value`, () => {
    expect(original).toContain(line);
    const variation = original.replace(line, changed);
    write(path, adjustTest?.(variation) ?? variation);
    try {
      const check = run();
      expect(check.exitCode).toBe(1);
      expect(check.stderr.toString()).toContain("README inventory differs from the declarations");
      const regenerate = run("--write");
      expect(regenerate.stderr.toString()).toBe("");
      expect(regenerate.exitCode).toBe(0);
      expect(fixtureReadme()).toContain(output);
      expect(run().exitCode).toBe(0);
    } finally {
      write(path, original);
      write("README.md", read("README.md"));
    }
  });

  for (const [variation, replacement] of [["deleted", ""], ["unreadable", unreadable]]) {
    test(`${name}: cannot pass or regenerate README when the declaration is ${variation}`, () => {
      expect(original).toContain(line);
      const target = variation === "deleted" ? new RegExp(`^.*${RegExp.escape(line)}.*$`, "m") : line;
      write(path, original.replace(target, replacement));
      try {
        const check = run();
        expect(check.exitCode).toBe(1);
        expect(check.stderr.toString()).toContain("README inventory");
        expect(run("--write").exitCode).toBe(1);
        expect(fixtureReadme() === read("README.md")).toBe(true);
      } finally {
        write(path, original);
      }
    });
  }

  if (adjustTest) {
    test(`${name}: conflicting setScript and testScript cannot regenerate README`, () => {
      write(path, original.replace(line, changed));
      try {
        const regenerate = run("--write");
        expect(regenerate.exitCode).toBe(1);
        expect(regenerate.stderr.toString()).toContain("conflicting");
        expect(fixtureReadme() === read("README.md")).toBe(true);
      } finally {
        write(path, original);
      }
    });
  }
}

test("Karabiner output follows the selected profile and ignores other profiles", () => {
  const path = ".config/karabiner/karabiner.json";
  const original = read(path);
  const data = JSON.parse(original);
  const current = data.profiles.find((profile: { selected?: boolean }) => profile.selected);
  current.selected = false;
  data.profiles.push({
    ...current,
    selected: true,
    complex_modifications: { rules: [{ description: "Rule from newly selected profile" }] },
  });
  write(path, JSON.stringify(data));
  try {
    expect(run("--write").exitCode).toBe(0);
    expect(fixtureReadme()).toContain("Karabiner · `Rule from newly selected profile`");
    expect(fixtureReadme()).not.toContain("Tap CMD to toggle Kana/Eisuu");
  } finally {
    write(path, original);
    write("README.md", read("README.md"));
  }
});

test("the AI inventory uses product names for declared launchers", () => {
  expect(fixtureReadme()).toContain("| AI連携 | Claude Code、Codex、");
  const path = "nix/modules/agent-launchers.nix";
  const original = read(path);
  write(path, original.replace('    "claude"\n', ""));
  try {
    expect(run("--write").exitCode).toBe(0);
    expect(fixtureReadme()).toContain("| AI連携 | Codex、");
  } finally {
    write(path, original);
    write("README.md", read("README.md"));
  }
});

for (const launcher of ['"unknown-agent"', "lib.optional enabled"]) {
  test(`an unmapped or nonliteral AI launcher fails the check: ${launcher}`, () => {
    const path = "nix/modules/agent-launchers.nix";
    const original = read(path);
    write(path, original.replace('"claude"', launcher));
    try {
      const regenerate = run("--write");
      expect(regenerate.exitCode).toBe(1);
      expect(regenerate.stderr.toString()).toContain("README inventory");
      expect(fixtureReadme() === read("README.md")).toBe(true);
    } finally {
      write(path, original);
    }
  });
}
