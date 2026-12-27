// Regenerate the public inventory without evaluating host-specific modules or reading HOME.
import { readFileSync, writeFileSync } from "node:fs";
import { generatedSection } from "./start-files";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const quoted = (line: string) => `\`${line}\``;
const list = (items: string[]) => items.length ? items.map(quoted).join("、") : "空";
const examples = (items: string[], selected: string[]) => list(items.filter((item) => selected.includes(item)));
const captures = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1]);
const required = (text: string, pattern: RegExp) => {
  const value = pattern.exec(text)?.[1];
  if (value === undefined) throw new Error(`README inventory source no longer matches ${pattern}`);
  return value;
};
const assignment = (text: string, name: string) =>
  required(text, new RegExp(`^\\s*${RegExp.escape(name)} = "?([^";\n]+)"?;`, "m"));
const details = (title: string, lines: string[]) => `<details>
<summary>${title}</summary>

${lines.join("\n")}

</details>`;

const appNix = read("nix/apps.nix");
const nixList = (text: string, field: string) =>
  required(text, new RegExp(`^ +${field} = (?:with [\\w.]+; )?\\[([\\s\\S]*?)\\];`, "m"))
    .split("\n").map((line) => line.split("#")[0].trim().replace(/^"|"$/g, "")).filter(Boolean);
const vendor: Record<string, { app: string }> = JSON.parse(read("nix/packages/apps.json"));
const brew = read(".config/homebrew/Brewfile");
const nixApps = nixList(appNix, "nixpkgs");
const nixGuiNames: Record<string, string> = { appcleaner: "AppCleaner", "ghostty-bin": "Ghostty" };
const vendorGui = nixList(appNix, "vendor").map((id) => vendor[id].app.replace(/\.app$/, ""));
const brewNames: Record<string, string> = {
  "1password": "1Password",
  azookey: "azooKey",
  "blackhole-2ch": "BlackHole 2ch",
  chatgpt: "ChatGPT",
  claude: "Claude",
  "docker-desktop": "Docker Desktop",
  firefox: "Firefox",
  "google-chrome": "Google Chrome",
  "grok-build-app": "Cursor",
  "karabiner-elements": "Karabiner-Elements",
  "logi-options+": "Logi Options+",
  nordvpn: "NordVPN",
  obs: "OBS Studio",
  raycast: "Raycast",
  "readdle-spark": "Spark Desktop",
  "stablyai/orca/orca": "Orca",
  "thebrowsercompany-dia": "Dia",
};
const brewApps = captures(brew, /^cask "([^"]+)"/gm).map((id) => brewNames[id] ?? id);
const storeApps = captures(brew, /^mas "([^"]+)",/gm);
const seeds = Object.keys(JSON.parse(read("nix/packages/seeds.json")))
  .map((id) => brewNames[id === "orca" ? "stablyai/orca/orca" : id] ?? id);
const loginApps = captures(read("nix/login-apps.nix"), /^\s+"([^"]+)"$/gm);

const tools = read("nix/tools.nix");
const toolGroups = [...tools.matchAll(/^  # (.+)\n((?:  (?!# ).+\n)+)/gm)];
const toolLabels: Record<string, string> = {
  Files: "ファイル",
  "Text and data": "テキスト・データ",
  Git: "Git",
  System: "システム",
  "Search and history": "検索・履歴",
  "Shell and editor": "シェル・編集",
  Development: "開発",
  Agents: "エージェント",
  "Cloud and infrastructure": "クラウド・インフラ",
  Databases: "データベース",
  Chains: "ブロックチェーン",
  "Media and documents": "メディア・文書",
  Network: "ネットワーク",
  "Apple apps": "Appleのアプリ連携",
};
const toolNames = (group: string) => group.trim().split("\n").map((line) => {
  if (line.includes("then dotfiles.mise else mise")) return "mise";
  if (line.includes("python3.withPackages")) return "python3 + pip";
  return line.trim().replace(/^(?:\(lib\.lowPrio |dotfiles\.|_)/, "").split(/[\s)]/, 1)[0];
});
const groups = toolGroups.filter(([, group]) => group !== "Languages")
  .map(([, group, entries]) => `- ${toolLabels[group] ?? group} · ${list(toolNames(entries))}`);
const runtimes = toolNames(toolGroups.find(([, group]) => group === "Languages")?.[2] ?? "");
const linux = read("nix/linux-tools.nix");
const macOnly = captures(linux, /^    (\w+) = "/gm);
const linuxExtra = captures(linux, /^      pkgs\.([\w-]+)$/gm);
const mise = Bun.TOML.parse(read(".config/mise/config.toml")) as {
  settings: { auto_install: boolean; disable_backends: string[]; idiomatic_version_file_enable_tools: string[] };
};

const winget = read("start/windows.winget");
const windowsApps = captures(winget, /^    properties: \{ id: ([\w.-]+), source: winget \}/gm);
const windowsSettings = captures(winget, /^  - name: ([^\n]+)\n    type: Microsoft\.DSC\./gm);
const windowsLabels: Record<string, string> = {
  "Show hidden files and file extensions": "隠しファイルと拡張子を表示",
  "Dark mode": "ダークモード",
  "Fastest key repeat, after the shortest wait": "最短・最速のキーリピート",
  "Caps Lock is Control": "Caps LockはControl",
  "Taskbar hides itself": "タスクバーは自動非表示",
  "Firewall on for every network": "全ネットワークのファイアウォールを有効化",
};
const windowsDisplay = required(winget, /powercfg \/change monitor-timeout-ac (\d+)/);
const windowsLock = Number(required(winget, /ScreenSaveTimeOut '(\d+)'/)) / 60;
const windowsVersions = read("start/windows.ps1");
const wslVersion = required(windowsVersions, /^\$WslVersion = \[version\]'([\d.]+)'/m);
const ubuntuVersion = required(windowsVersions, /\/ubuntu-([\d.]+)-wsl-arm64\.wsl'/);
const mac = read("nix/modules/darwin/defaults.nix");
const keyRepeat = (key: string) => required(read(".config/macos/defaults.conf"), new RegExp(`^NSGlobalDomain +${key} +int +([0-9]+)$`, "m"));
const idle = read("nix/modules/darwin/idle.nix");
const display = required(idle, /displaysleep (\d+)/);
const saver = Number(required(idle, /idleTime -int (\d+)/)) / 60;
const macSystem = read("nix/modules/darwin/system.nix");
const gc = required(macSystem, /nix\.gc = \{([\s\S]*?)\n  \};/);
const nixos = read("nix/modules/nixos/default.nix");
const stages = captures(read("nix/modules/darwin/default.nix"), /^      (\w+) = stage /gm);
const networkProfile = required(read(".config/macos/network/active-profile"), /^([\w-]+)$/m);
const editors = captures(required(read("nix/modules/home/programs/vscode.nix"), /app = \[([\s\S]*?)\];/), /"([^"]+)"/g);
const vscode = read(".vscode/settings.json");
const vsSetting = (name: string) => required(vscode, new RegExp(`"${RegExp.escape(name)}": ([^\\n,]+)`)).replaceAll('"', "");
const nvim = read(".config/nvim/lua/config/options.lua");
const nvimValue = (name: string) => required(nvim, new RegExp(`^vim\\.opt\\.${name} = ([0-9]+)`, "m"));
const chrome = required(read("nix/modules/home/darwin/chrome.nix"), /extensions = \[([\s\S]*?)\];/);
const extensionIds = captures(chrome, /\bid\s*=\s*"([a-p]{32})"/g);
if (chrome.trim() && extensionIds.length === 0) throw new Error("Unrecognized Chrome extension declaration");
const shortcut = Bun.TOML.parse(read(".config/macos/app-shortcuts.toml")) as {
  apps: { name: string; key: string }[];
};
const raycast = read(".config/raycast/defaults.conf");
const raycastKey = required(raycast, /^raycastGlobalHotkey +string +(\S+)/m);
const karabiner = read(".config/karabiner/karabiner.json");
const karabinerRules = captures(karabiner, /^ {24}"description": "([^"]+)"/gm);
const { profiles } = JSON.parse(karabiner) as { profiles: {
  selected?: boolean;
  simple_modifications: { from: { key_code: string }; to: { key_code: string }[] }[];
}[] };
const simpleKeys = profiles.find(({ selected }) => selected)?.simple_modifications ?? [];
const capsLock = simpleKeys.find(({ from }) => from.key_code === "caps_lock")?.to.map(({ key_code }) => key_code) ?? [];
const ghostty = read(".config/ghostty/config");
const ghosttyFonts = captures(ghostty, /^font-family = (\S.*)$/gm);
const agentGroup = groups.find((line) => line.startsWith("- エージェント ·"));
const defaultText = (value: string) => value === "true" ? "オン" : "オフ";
const macApps = [...nixApps.filter((id) => id in nixGuiNames).map((id) => nixGuiNames[id]), ...vendorGui];
const cli = toolGroups.flatMap(([, , entries]) => toolNames(entries));
const appearance = assignment(mac, "AppleInterfaceStyle");
const keyRepeatInterval = Number(keyRepeat("KeyRepeat")) * 15;
const raycastShortcut = raycastKey === "Control-49" ? "Control+Space" : quoted(raycastKey);
const macFonts = nixList(appNix, "fonts");
const windowsAppNames: Record<string, string> = { "Google.Chrome": "Chrome", "Microsoft.WindowsTerminal": "Windows Terminal" };
const windowsExamples = windowsApps.filter((id) => id in windowsAppNames).map((id) => windowsAppNames[id]);
const runtimeExamples = runtimes.filter((name) => name.startsWith("nodejs_") || name === "python3 + pip");

const inventory = `| 項目 | 既定の構成・同梱設定 |
| --- | --- |
| アプリ | Macは${examples([...macApps, ...brewApps], ["Ghostty", "Obsidian", "Raycast"])}、Windowsは${list(windowsExamples)} |
| CLI・言語 | Mac・Linux・WSLに${examples(cli, ["ripgrep", "git", "mise"])}、${list(runtimeExamples)} |
| エディタ・シェル | ${examples(cli, ["fish", "neovim"])}、${list(editors)}の共通設定 |
| OS設定 | Macは${quoted(appearance)}とキーリピート${keyRepeatInterval}ms、Windowsは${windowsSettings.includes("Show hidden files and file extensions") ? windowsLabels["Show hidden files and file extensions"] : "wingetで設定"} |
| キー | MacのRaycastは${raycastShortcut}、Caps Lockは${list(capsLock)} |
| フォント | Macに${list(macFonts)} |
| Chrome拡張 | 共有一覧は${extensionIds.length === 0 ? "空(0件)" : `${extensionIds.length}件`} |
| AI連携 | Claude Code、Codex、${examples(cli, ["apm", "playwright-cli"])} |

Macはnix-darwinとHome Manager、Linux・WSLはHome Manager、Windows側はwingetで構成します。任意の機能と設定値は以下で確認できます。

${details("アプリの一覧と任意の配置・起動", [
  `- Nix · ${list(macApps)}。配置先は${quoted("/Applications/Nix Apps")}。`,
  `- Homebrew · ${list(brewApps)}`,
  `- App Store · ${list(storeApps)}`,
  `- その他のMac向けパッケージ · ${list(nixApps.filter((id) => !(id in nixGuiNames)))}、${list(captures(brew, /^brew "([^"]+)"/gm))}`,
  `- WindowsのwingetパッケージID · ${list(windowsApps)}`,
  `- [任意のNix初回配置](docs/seed-apps.md) · ${list(seeds)}`,
  `- [任意のユーザー領域へのNix配布・自動更新](docs/app-updates.md) · ${list(nixList(appNix, "user"))}`,
  `- [任意のログイン時起動](docs/login-apps.md) · ${list(loginApps)}`,
])}

${details("CLI・言語・miseの一覧", [
  `- Mac専用 · ${list(macOnly)}。Linux・WSLには${list(linuxExtra)}も入ります。WSL ${wslVersion}はUbuntu ${ubuntuVersion}を使います。`,
  `- Nixの既定ランタイム · ${list(runtimes)}`,
  `- miseのプロジェクト別の版指定 · ${list(mise.settings.idiomatic_version_file_enable_tools)}。自動導入は${defaultText(String(mise.settings.auto_install))}。無効なバックエンドは${list(mise.settings.disable_backends)}。`,
  `- Rustのツールチェーン導入は任意です。Vite+を別途入れた場合は${quoted("vp env off")}を使います。[JavaScriptとPythonの版管理](docs/js-python-toolchain.md)`,
  ...groups,
])}

${details("エディタ・シェル・ターミナルの設定", [
  `- NeovimはLazyVimを使います。インデントは${nvimValue("shiftwidth")}、タブ幅は${nvimValue("tabstop")}。`,
  `- ${list(editors)}は共通設定。エディタ文字サイズは${vsSetting("editor.fontSize")}、内蔵ターミナルは${vsSetting("terminal.integrated.fontSize")}。Macでの既定ターミナルプロファイルは${quoted(vsSetting("terminal.integrated.defaultProfile.osx"))}。`,
  `- Ghosttyのテーマは${quoted(required(ghostty, /^theme = (.+)$/m))}、文字サイズは${required(ghostty, /^font-size = (\d+)$/m)}。WezTerm設定も同梱します。`,
  "- MacはOS同梱のzshを使います。NixOSではfishがログインシェルです。Mac、NixOS以外のLinux、WSLでは任意で切り替えます。",
])}

${details("OS設定の詳細", [
  `- Mac · 外観は${quoted(appearance)}、アイコンは${quoted(assignment(mac, "AppleIconAppearanceTheme"))}。キーリピートの開始まで${Number(keyRepeat("InitialKeyRepeat")) * 15}ms。Dockは${quoted(assignment(mac, "orientation"))}、自動非表示は${defaultText(assignment(mac, "autohide"))}。ファイアウォールは${defaultText(assignment(macSystem, "networking.applicationFirewall.enable"))}、sudoのTouch IDは${defaultText(assignment(macSystem, "security.pam.services.sudo_local.touchIdAuth"))}。画面オフ${display}分、スクリーンセーバー${saver}分。`,
  `- Windows · ${windowsSettings.filter((setting) => setting in windowsLabels).map((setting) => windowsLabels[setting]).join("、")}。画面オフは最長${windowsDisplay}分、ロックは最長${windowsLock}分。`,
  `- Linux · NixOSのロケールは${quoted(assignment(nixos, "i18n.defaultLocale"))}、ファイアウォールは${defaultText(assignment(nixos, "networking.firewall.enable"))}、SSH受け付けは既定オフ。UbuntuなどのLinuxとWSLにはホームの設定を適用します。`,
  `- Mac · Finderは隠しファイル、パスバー、ステータスバーを表示。新規ウィンドウは${quoted(assignment(mac, "NewWindowTarget"))}。スクリーンショットは${quoted(assignment(mac, "screencapture.type"))}。トラックパッドの速度は${quoted(assignment(mac, '"com.apple.trackpad.scaling"'))}、マウスの速度は${quoted(required(mac, /"com\.apple\.mouse\.scaling" = ([^;]+);/))}。`,
  `- MacのNixストアの自動整理 · ${defaultText(assignment(gc, "automatic"))}。${["日", "月", "火", "水", "木", "金", "土"][Number(assignment(gc, "Weekday"))]}曜${assignment(gc, "Hour")}:${assignment(gc, "Minute").padStart(2, "0")}、対象は${quoted(assignment(gc, "options"))}。`,
  `- WindowsのDSCリソース · ${windowsSettings.join(" · ")}`,
  `- Macの任意機能 · ${list(stages)}。ネットワークの宣言済みプロファイルは${quoted(networkProfile)}。`,
])}

${details("ショートカット・フォント・Chrome拡張の設定", [
  `- Karabiner · ${list(karabinerRules)}`,
  `- [任意のMacアプリ切り替え](docs/orca-shortcuts.md) · Control+Option+Shift+Command+割り当てキー(${shortcut.apps.map(({ name, key }) => `${quoted(key)} ${name}`).join(" · ")})`,
  `- Ghosttyのフォント指定 · ${list(ghosttyFonts)}。必要なフォントは別途導入します。`,
  `- [Chrome拡張の設定](docs/chrome-extensions.md) · ${list(extensionIds)}`,
])}

${details("AIツールと任意の連携", [
  "- MacはClaude CodeとCodexを公式版で導入。Linux・WSLはNixの起動コマンドがユーザー領域の公式版を呼びます。",
  agentGroup,
  "- 任意 · [Blender MCP](docs/blender-mcp.md)、Superwhisperのローカル語彙とモードの同期、[1PasswordのSSH・Git連携](docs/secrets.md#sshとgitのスイッチ)",
].filter((line) => line !== undefined))}`;

const readme = read("README.md");
const expected = generatedSection(readme, "INVENTORY", inventory);
if (readme !== expected) {
  if (process.argv.includes("--write")) writeFileSync(new URL("README.md", root), expected);
  else {
    console.error("[fail] README inventory differs from the declarations; run bun scripts/readme-inventory.ts --write");
    process.exitCode = 1;
  }
}
