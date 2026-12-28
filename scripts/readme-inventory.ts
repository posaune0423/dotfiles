// Regenerate the public inventory without evaluating host-specific modules or reading HOME.
import { readFileSync, writeFileSync } from "node:fs";
import { nixSettings } from "./readme-nix-settings";
import { windowsSettings } from "./readme-windows-settings";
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
const onOff = (value: boolean) => value ? "オン" : "オフ";
const nixString = String.raw`"(?:[^"\\]|\\[\s\S])*"`;
const nixBlockComment = String.raw`\/\*[\s\S]*?\*\/`;
const nixComment = String.raw`#[^\n]*|${nixBlockComment}`;
const withoutNixComments = (text: string) => text.replace(new RegExp(`${nixString}|${nixComment}`, "g"),
  (token) => token.startsWith('"') ? token : " ");
const declarationLines = (text: string) => text.split("\n").map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"));
function checkSettings(source: string, names: string[], known: string) {
  const allowed = new Set(known.match(/(?:\$\{[^}]+\}|"[^"]+"|[^\s])+/g));
  const unlisted = names.filter((name) => !allowed.has(name));
  if (unlisted.length) throw new Error(`README inventory has undocumented settings in ${source}: ${unlisted.join(", ")}`);
}
const scopedKeys = (scope: string, keys: string) =>
  keys.trim().split(/\s+/).map((key) => `${scope}.${key}`).join(" ");
function readNixSettings(path: string, known: string) {
  const settings = nixSettings(read(path), path);
  checkSettings(path, [...settings.keys()], known);
  return (name: string, pattern: RegExp) => {
    for (const [parent, expression] of settings) {
      if (name.startsWith(parent + ".") && expression !== "{}") {
        throw new Error(`README inventory expected a literal attribute set for ${parent} in ${path}`);
      }
    }
    const value = settings.get(name)?.match(pattern)?.[1];
    if (value === undefined) throw new Error(`README inventory expected ${name} in ${path} to match ${pattern}`);
    return value;
  };
}
type NixSetting = ReturnType<typeof readNixSettings>;
const assignment = (setting: NixSetting, name: string) =>
  setting(name, /^("[^"\\$\n]*"|[0-9]+(?:\.[0-9]+)?)$/).replace(/^"|"$/g, "");
const nixToggle = (setting: NixSetting, name: string, defaultable = false) =>
  onOff(setting(name, defaultable ? /^(?:lib\.mkDefault )?(true|false)$/ : /^(true|false)$/) === "true");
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
// Keep one Brewfile declaration per line, including when it has options or a comment.
const brewDeclaration = /^\s*(?:#|$)|^(?:(?:tap|brew|cask) "[^"]+"(?:,[^;#]+)?|mas "[^"]+", id: \d+)[ \t]*(?:#.*)?$/;
const unsupportedBrew = brew.split("\n").filter((line) => !brewDeclaration.test(line));
if (unsupportedBrew.length) throw new Error(`README inventory cannot read Brewfile declarations: ${unsupportedBrew.join(", ")}`);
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
const loginSource = withoutNixComments(read("nix/login-apps.nix"));
const loginList = required(loginSource.trim(), /^\[([\s\S]*)\]$/);
const loginEntry = /"([^"\\$\n]+)"/g;
const loginApps = captures(loginList, loginEntry);
if (loginList.replace(loginEntry, "").trim()) throw new Error("README inventory cannot read a login app declaration");

const toolCommentLines = String.raw`(?:[ \t]*(?:#[^\n]*)?\n)*`;
const toolLists = new RegExp(
  String.raw`^${toolCommentLines}pkgs: with pkgs; \[([\s\S]*?)\n\][ \t]*\n${toolCommentLines}`
    + String.raw`\+\+ lib\.optionals \(stdenv\.hostPlatform\.system == "aarch64-darwin"\) \[([\s\S]*?)\n\]`
    + String.raw`[ \t]*(?:\n${toolCommentLines}[ \t]*(?:#[^\n]*)?)?$`,
);
const toolDeclarations = toolLists.exec(read("nix/tools.nix"));
if (!toolDeclarations) throw new Error("README inventory expected the common and Apple Silicon lists in nix/tools.nix");
const [, tools, appleSilicon] = toolDeclarations;
const toolGroup = /^  # (.+)\n([\s\S]*?)(?=^  # |(?![\s\S]))/gm;
const ungroupedTools = declarationLines(tools.replace(toolGroup, ""));
if (ungroupedTools.length) throw new Error(`README inventory found CLI tools outside a group: ${ungroupedTools.join(", ")}`);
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
const packagePath = String.raw`[a-zA-Z_][\w'-]*(?:\.[a-zA-Z_][\w'-]*)*`;
const shellApplication = String.raw`\(\s*writeShellApplication\s*\{\s*name\s*=\s*"(?<application>[\w-]+)"\s*;`
  + String.raw`\s*runtimeInputs\s*=\s*\[\s*(?:${packagePath}(?:\s+${packagePath})*)?\s*\]\s*;`
  + String.raw`\s*text\s*=\s*builtins\.readFile\s+\.\.\/scripts\/[\w.-]+\s*;\s*\}\s*\)`;
const toolEntry = new RegExp(`^(?:${[
  String.raw`\(if\s+stdenv\.hostPlatform\.isDarwin\s+then\s+(?<mise>dotfiles\.mise)\s+else\s+mise\)`,
  String.raw`\((?<python>python3\.withPackages)\s+\(ps:\s*\[\s*ps\.pip\s*\]\)\)`,
  String.raw`\(lib\.lowPrio\s+(?<lowPriority>${packagePath})\)`,
  shellApplication,
  `(?<package>${packagePath})`,
].join("|")})(?=\\s|$)`);
function toolNames(entries: string): string[] {
  let remaining = withoutNixComments(entries).trim();
  const names: string[] = [];
  while (remaining) {
    const match = toolEntry.exec(remaining);
    if (!match?.groups) throw new Error(`README inventory has an unsupported tool declaration in nix/tools.nix: ${remaining.split("\n", 1)[0]}`);
    const { mise, python, lowPriority, application, package: pkg } = match.groups;
    const name = application ?? lowPriority ?? pkg ?? mise;
    names.push(python ? "python3 + pip" : name.replace(/^(?:dotfiles\.|_)/, ""));
    remaining = remaining.slice(match[0].length).trimStart();
  }
  return names;
}
const toolGroups = [...tools.matchAll(toolGroup)].map(([, group, entries]) => ({ group, names: toolNames(entries) }));
const groups = toolGroups.filter(({ group }) => group !== "Languages")
  .map(({ group, names }) => `- ${toolLabels[group] ?? group} · ${list(names)}`);
const runtimes = toolGroups.find(({ group }) => group === "Languages")?.names ?? [];
const appleSiliconTools = toolNames(appleSilicon);
const linux = read("nix/linux-tools.nix");
const macOnly = captures(linux, /^    (\w+) = "/gm);
const linuxExtra = captures(linux, /^      pkgs\.([\w-]+)$/gm);
const mise = Bun.TOML.parse(read(".config/mise/config.toml")) as {
  settings: { auto_install: boolean; disable_backends: string[]; idiomatic_version_file_enable_tools: string[] };
};
if (typeof mise.settings.auto_install !== "boolean") {
  throw new Error("README inventory expected a boolean for mise auto_install");
}

type WindowsResource = { name: string; type: string; properties?: Record<string, unknown> };
const { resources: windowsResources } = Bun.YAML.parse(read("start/windows.winget")) as { resources: WindowsResource[] };
const windowsPackageType = "Microsoft.WinGet/Package";
const windowsScriptType = "Microsoft.DSC.Transitional/WindowsPowerShellScript";
for (const { name, type } of windowsResources) {
  if (type !== windowsPackageType && type !== windowsScriptType) {
    throw new Error(`README inventory cannot document Windows resource ${name} of type ${type}`);
  }
}
const windowsPackages = new Map<string, string[]>();
for (const { properties } of windowsResources.filter(({ type }) => type === windowsPackageType)) {
  const { id, source } = properties ?? {};
  if (typeof id !== "string" || !/^[\w.-]+$/.test(id) || typeof source !== "string" || !/^[\w.-]+$/.test(source)) {
    throw new Error("README inventory expected literal Windows package id and source");
  }
  const packages = windowsPackages.get(source) ?? [];
  packages.push(id);
  windowsPackages.set(source, packages);
}
if (!windowsPackages.size) throw new Error("README inventory found no Windows package declarations");

const windowsScripts = windowsResources
  .filter(({ type }) => type === windowsScriptType)
  .map(({ name, properties }) => {
    const { setScript, testScript } = properties ?? {};
    if (typeof name !== "string" || typeof setScript !== "string" || typeof testScript !== "string") {
      throw new Error("README inventory expected a Windows DSC name, setScript and testScript");
    }
    return { name, setScript, testScript };
  });
const windows = windowsSettings(windowsScripts);
const windowsVersions = read("start/windows.ps1");
const wslVersion = required(windowsVersions, /^\$WslVersion = \[version\]'([\d.]+)'/m);
const ubuntuVersion = required(windowsVersions, /\/ubuntu-([\d.]+)-wsl-arm64\.wsl'/);
// README describes selected defaults. Existing keys outside that summary are explicit so
// a new declaration in these modules needs an inventory decision before it can pass.
const hotKeys = 'dotfiles.defaultEntries."com.apple.symbolichotkeys".AppleSymbolicHotKeys';
const mac = readNixSettings("nix/modules/darwin/defaults.nix", `
  imports assertions assertions.assertion assertions.message system.defaults
  ${hotKeys} ${scopedKeys(hotKeys, '"64" "65"')}
  ${scopedKeys("let", 'parse typed typed.int typed.bool typed.bool."true" typed.bool."false" typed.string setting')}
  let.setting.let.field let.setting.\${field 0}.\${field 1} let.declaredTwice let.declaredTwice.let.field
  ${scopedKeys("let", "macos raycast disabledShortcut custom")}
  ${scopedKeys("let.disabledShortcut", "enabled value value.type value.parameters")}
  ${scopedKeys("let.custom", 'NSGlobalDomain "com.apple.finder".FXPreferredGroupBy "com.apple.Terminal".SecureKeyboardEntry')}
  ${scopedKeys("let.custom.NSGlobalDomain", `
    AppleLanguages AppleLocale SLSMenuBarUseBlurredAppearance NSPreferredWebServices.NSWebServicesProviderWebSearch
    NSPreferredWebServices.NSWebServicesProviderWebSearch.NSDefaultDisplayName
    NSPreferredWebServices.NSWebServicesProviderWebSearch.NSProviderIdentifier
  `)}
  ${scopedKeys("system.defaults", `
    NSGlobalDomain ".GlobalPreferences"."com.apple.mouse.scaling" trackpad finder dock
    WindowManager.EnableTiledWindowMargins screencapture.type CustomUserPreferences
  `)}
  ${scopedKeys("system.defaults.NSGlobalDomain", `
    AppleInterfaceStyle AppleIconAppearanceTheme AppleReduceDesktopTinting AppleKeyboardUIMode
    "com.apple.keyboard.fnState" "com.apple.mouse.tapBehavior" "com.apple.trackpad.scaling" AppleShowAllExtensions
    "com.apple.sound.beep.volume"
  `)}
  ${scopedKeys("system.defaults.trackpad", "Clicking TrackpadRightClick TrackpadThreeFingerDrag")}
  ${scopedKeys("system.defaults.finder", `
    AppleShowAllFiles ShowPathbar ShowStatusBar FXPreferredViewStyle NewWindowTarget
    ShowMountedServersOnDesktop FXRemoveOldTrashItems
  `)}
  ${scopedKeys("system.defaults.dock", "autohide magnification tilesize largesize orientation")}
`);
const macDefault: NixSetting = (name, pattern) => mac(`system.defaults.${name}`, pattern);
const finder: NixSetting = (name, pattern) => macDefault(`finder.${name}`, pattern);
const macDefaults = read(".config/macos/defaults.conf");
checkSettings("macOS defaults", declarationLines(macDefaults).map((line) => line.split(/\s+/, 2).join(".")),
  "NSGlobalDomain.KeyRepeat NSGlobalDomain.InitialKeyRepeat NSGlobalDomain.ApplePressAndHoldEnabled");
const keyRepeat = (key: string) => required(macDefaults, new RegExp(`^NSGlobalDomain +${key} +int +([0-9]+)$`, "m"));
const idle = read("nix/modules/darwin/idle.nix");
const idleCommands = declarationLines(required(idle, /postActivation\.text = ''\n([\s\S]*?)^  '';/m));
const displayCommand = /^\/usr\/bin\/pmset -a displaysleep (\d+)$/m;
const saverCommand = /^launchctl asuser "\$\(id -u -- \$\{user\}\)" sudo --user=\$\{user\} -- defaults -currentHost write com\.apple\.screensaver idleTime -int (\d+)$/m;
const otherIdleCommands = idleCommands.filter((line) => !displayCommand.test(line) && !saverCommand.test(line));
if (otherIdleCommands.length || idleCommands.length !== 2) {
  throw new Error(`README inventory expected the display and screensaver settings in idle.nix: ${otherIdleCommands.join(", ")}`);
}
const display = required(idleCommands.join("\n"), displayCommand);
const saver = Number(required(idleCommands.join("\n"), saverCommand)) / 60;
const macSystem = readNixSettings("nix/modules/darwin/system.nix", `
  let.username let.homeDirectory let.hostName
  system.stateVersion system.primaryUser users.users.\${username}.home networking.hostName networking.computerName
  nix.settings nix.settings.experimental-features nix.settings.max-jobs nix.settings.cores
  nix.gc ${scopedKeys("nix.gc", "automatic interval interval.Weekday interval.Hour interval.Minute options")}
  programs.zsh.enable programs.bash.enable environment.shells networking.applicationFirewall.enable
  security.pam.services.sudo_local.touchIdAuth services.openssh.hostKeys
`);
const gc: NixSetting = (name, pattern) => macSystem(`nix.gc.${name}`, pattern);
const nixosUser = "users.users.${cfg.username}";
const nixos = readNixSettings("nix/modules/nixos/default.nix", `
  let.cfg imports dotfiles.homeDirectory system.stateVersion networking.hostName ${nixosUser}
  ${scopedKeys(nixosUser, "isNormalUser home extraGroups shell")}
  programs.fish.enable networking.firewall.enable services.openssh.enable services.openssh.settings
  ${scopedKeys("services.openssh.settings", "PasswordAuthentication KbdInteractiveAuthentication PermitRootLogin")}
  programs._1password-gui programs._1password-gui.enable programs._1password-gui.polkitPolicyOwners
  programs._1password.enable programs.nix-ld.enable
  i18n.defaultLocale nix.settings.experimental-features environment.systemPackages home-manager
  ${scopedKeys("home-manager", "useGlobalPkgs useUserPackages users.${cfg.username}.imports extraSpecialArgs.host")}
`);
const nixosShell = nixos(`${nixosUser}.shell`, /^pkgs\.([\w-]+)$/);
const nixosSsh = nixToggle(nixos, "services.openssh.enable", true);
const stages = captures(read("nix/modules/darwin/default.nix"), /^      (\w+) = stage /gm);
const networkProfile = required(read(".config/macos/network/active-profile"), /^([\w-]+)$/m);
const editors = captures(required(read("nix/modules/home/programs/vscode.nix"), /app = \[([\s\S]*?)\];/), /"([^"]+)"/g);
const vscode = Bun.JSONC.parse(read(".vscode/settings.json")) as Record<string, unknown>;
const vsSetting = (name: string) => {
  const value = vscode[name];
  if (typeof value !== "string" && typeof value !== "number") {
    throw new Error(`README inventory expected a VS Code value for ${name}`);
  }
  return String(value);
};
const nvim = read(".config/nvim/lua/config/options.lua");
const nvimValue = (name: string) => required(nvim, new RegExp(`^vim\\.opt\\.${name} = ([0-9]+)$`, "m"));
const wezterm = required(read("nix/modules/home/programs/wezterm.nix"),
  /^[ \t]*dotfiles\.links\."\.config\/wezterm" = ("[^"\\$\n]*"|[0-9]+(?:\.[0-9]+)?);[ \t]*$/m).replace(/^"|"$/g, "");
const chrome = required(read("nix/modules/home/darwin/chrome.nix"), /extensions = \[([\s\S]*?)\];/).replace(/#[^\n]*/g, "");
const chromeEntry = /"([a-p]{32})"|\{\s*id\s*=\s*"([a-p]{32})"\s*;\s*\}/g;
const extensionIds = [...chrome.matchAll(chromeEntry)].map(([, id, attributeId]) => id ?? attributeId);
if (chrome.replace(chromeEntry, "").trim()) throw new Error("README inventory has an unsupported Chrome extension declaration");
const shortcut = Bun.TOML.parse(read(".config/macos/app-shortcuts.toml")) as {
  apps: { name: string; key: string }[];
};
const raycast = read(".config/raycast/defaults.conf");
checkSettings("Raycast defaults", declarationLines(raycast).map((line) => line.split(/\s+/, 1)[0]), `
  raycastGlobalHotkey raycastPreferredWindowMode raycastShouldFollowSystemAppearance enforcedInputSourceIDOnOpen
  navigationCommandStyleIdentifierKey useHyperKeyIcon emojiPicker_skinTone script-command-mode script-command-template
`);
const raycastKey = required(raycast, /^raycastGlobalHotkey +string +(\S+)/m);
const { profiles } = JSON.parse(read(".config/karabiner/karabiner.json")) as { profiles: {
  selected?: boolean;
  simple_modifications: { from: { key_code: string }; to: { key_code: string }[] }[];
  complex_modifications?: { rules?: { description?: unknown }[] };
}[] };
const selectedProfiles = profiles.filter(({ selected }) => selected === true);
if (selectedProfiles.length !== 1) throw new Error("README inventory expected one selected Karabiner profile");
const selectedProfile = selectedProfiles[0];
const karabinerRules = (selectedProfile.complex_modifications?.rules ?? []).map(({ description }) => {
  if (typeof description !== "string" || !description.trim()) {
    throw new Error("README inventory expected a description for each selected Karabiner rule");
  }
  return description;
});
const simpleKeys = selectedProfile.simple_modifications ?? [];
const keyCode = (key: { key_code: string }) => {
  if (typeof key?.key_code !== "string") throw new Error("README inventory cannot read a selected Karabiner simple key mapping");
  return key.key_code;
};
const capsLock = simpleKeys.filter(({ from }) => keyCode(from) === "caps_lock").flatMap(({ to }) => to.map(keyCode));
const otherSimpleKeys = simpleKeys.filter(({ from }) => keyCode(from) !== "caps_lock")
  .map(({ from, to }) => `${quoted(keyCode(from))} → ${list(to.map(keyCode))}`);
const ghostty = read(".config/ghostty/config");
const ghosttyFonts = captures(ghostty, /^font-family = (\S.*)$/gm);
const agentGroup = groups.find((line) => line.startsWith("- エージェント ·"));
const launcherList = required(read("nix/modules/agent-launchers.nix"), /^  \[\n([\s\S]*?)^  \]$/m);
const launcherNames = new Map([["claude", "Claude Code"], ["codex", "Codex"]]);
const agentLaunchers = launcherList.split("\n").filter((line) => line.trim()).map((line) => {
  const command = required(line, /^    "([\w-]+)"$/);
  const name = launcherNames.get(command);
  if (!name) throw new Error(`README inventory has no display name for launcher ${command}`);
  return name;
});
const shortcutModifiers = required(read("scripts/macos-app-shortcut-workflow.ts"), /^export const modifiers = "([^"]+)";$/m);
const macApps = [...nixApps.filter((id) => id in nixGuiNames).map((id) => nixGuiNames[id]), ...vendorGui];
const cli = toolGroups.flatMap(({ names }) => names);
const appearance = assignment(macDefault, "NSGlobalDomain.AppleInterfaceStyle");
const keyRepeatInterval = Number(keyRepeat("KeyRepeat")) * 15;
const raycastShortcut = raycastKey === "Control-49" ? "Control+Space" : quoted(raycastKey);
const macFonts = nixList(appNix, "fonts");
const windowsAppNames: Record<string, string> = { "Google.Chrome": "Chrome", "Microsoft.WindowsTerminal": "Windows Terminal" };
const windowsExamples = [...windowsPackages.values()].flat()
  .filter((id) => id in windowsAppNames).map((id) => windowsAppNames[id]);
const runtimeExamples = runtimes.filter((name) => name.startsWith("nodejs_") || name === "python3 + pip");

const inventory = `| 項目 | 既定の構成・同梱設定 |
| --- | --- |
| アプリ | Macは${examples([...macApps, ...brewApps], ["Ghostty", "Obsidian", "Raycast"])}、Windowsは${list(windowsExamples)} |
| CLI・言語 | Mac・Linux・WSLに${examples(cli, ["ripgrep", "git", "mise"])}、${list(runtimeExamples)} |
| エディタ・シェル | ${examples(cli, ["fish", "neovim"])}、${list(editors)}の共通設定 |
| OS設定 | Macは${quoted(appearance)}とキーリピート${keyRepeatInterval}ms、Windowsでは${windows.explorer} |
| キー | MacのRaycastは${raycastShortcut}、Caps Lockは${list(capsLock)} |
| フォント | Macに${list(macFonts)} |
| Chrome拡張 | 共有一覧は${extensionIds.length === 0 ? "空(0件)" : `${extensionIds.length}件`} |
| AI連携 | ${[...agentLaunchers, examples(cli, ["apm", "playwright-cli"])].join("、")} |

${details("アプリの一覧と任意の配置・起動", [
  `- Nix · ${list(macApps)}`,
  `- Homebrew · ${list(brewApps)}`,
  `- App Store · ${list(storeApps)}`,
  `- その他のMac向けパッケージ · ${list(nixApps.filter((id) => !(id in nixGuiNames)))}、${list(captures(brew, /^brew "([^"]+)"/gm))}`,
  ...[...windowsPackages].map(([source, packages]) => `- WindowsパッケージID(配布元${quoted(source)}) · ${list(packages)}`),
  `- [任意のNix初回配置](docs/seed-apps.md) · ${list(seeds)}`,
  `- [任意のユーザー領域へのNix配布・自動更新](docs/app-updates.md) · ${list(nixList(appNix, "user"))}`,
  `- [任意のログイン時起動](docs/login-apps.md) · ${list(loginApps)}`,
])}

${details("CLI・言語・miseの一覧", [
  `- Mac専用 · ${list(macOnly)}。Linux・WSLには${list(linuxExtra)}も入ります。WSL ${wslVersion}はUbuntu ${ubuntuVersion}を使います。`,
  `- Apple Silicon専用 · ${list(appleSiliconTools)}`,
  `- Nixの既定ランタイム · ${list(runtimes)}`,
  `- miseのプロジェクト別の版指定 · ${list(mise.settings.idiomatic_version_file_enable_tools)}。自動導入は${onOff(mise.settings.auto_install)}。無効なバックエンドは${list(mise.settings.disable_backends)}。`,
  "- [JavaScriptとPythonの版管理](docs/js-python-toolchain.md)",
  ...groups,
])}

${details("エディタ・シェル・ターミナルの設定", [
  `- Neovimのインデントは${nvimValue("shiftwidth")}、タブ幅は${nvimValue("tabstop")}。`,
  `- ${list(editors)}は共通設定。エディタ文字サイズは${vsSetting("editor.fontSize")}、内蔵ターミナルは${vsSetting("terminal.integrated.fontSize")}。Macでの既定ターミナルプロファイルは${quoted(vsSetting("terminal.integrated.defaultProfile.osx"))}。`,
  `- Ghosttyのテーマは${quoted(required(ghostty, /^theme = (.+)$/m))}、文字サイズは${required(ghostty, /^font-size = (\d+)$/m)}。WezTermのリンク元は${quoted(wezterm)}。`,
  `- NixOSのログインシェルは${quoted(nixosShell)}。`,
])}

${details("OS設定の詳細", [
  `- Mac · 外観は${quoted(appearance)}、アイコンは${quoted(assignment(macDefault, "NSGlobalDomain.AppleIconAppearanceTheme"))}。キーリピートの開始まで${Number(keyRepeat("InitialKeyRepeat")) * 15}ms。Dockは${quoted(assignment(macDefault, "dock.orientation"))}、自動非表示は${nixToggle(macDefault, "dock.autohide")}。ファイアウォールは${nixToggle(macSystem, "networking.applicationFirewall.enable")}、sudoのTouch IDは${nixToggle(macSystem, "security.pam.services.sudo_local.touchIdAuth")}。画面オフ${display}分、スクリーンセーバー${saver}分。`,
  ...windows.lines,
  `- Linux · NixOSのロケールは${quoted(assignment(nixos, "i18n.defaultLocale"))}、ファイアウォールは${nixToggle(nixos, "networking.firewall.enable")}、SSH受け付けの既定値は${nixosSsh}。`,
  `- Mac · Finderの隠しファイル表示は${nixToggle(finder, "AppleShowAllFiles")}、パスバーは${nixToggle(finder, "ShowPathbar")}、ステータスバーは${nixToggle(finder, "ShowStatusBar")}。新規ウィンドウは${quoted(assignment(finder, "NewWindowTarget"))}。スクリーンショットは${quoted(assignment(macDefault, "screencapture.type"))}。トラックパッドの速度は${quoted(assignment(macDefault, 'NSGlobalDomain."com.apple.trackpad.scaling"'))}、マウスの速度は${quoted(assignment(macDefault, '".GlobalPreferences"."com.apple.mouse.scaling"'))}。`,
  `- MacのNixストアの自動整理 · ${nixToggle(gc, "automatic")}。${["日", "月", "火", "水", "木", "金", "土"][Number(assignment(gc, "interval.Weekday"))]}曜${assignment(gc, "interval.Hour")}:${assignment(gc, "interval.Minute").padStart(2, "0")}、対象は${quoted(assignment(gc, "options"))}。`,
  `- Macの任意機能 · ${list(stages)}。ネットワークの宣言済みプロファイルは${quoted(networkProfile)}。`,
])}

${details("ショートカット・フォント・Chrome拡張の設定", [
  `- Karabiner · ${list(karabinerRules)}`,
  ...otherSimpleKeys.map((mapping) => `- Karabiner · ${mapping}`),
  `- [任意のMacアプリ切り替え](docs/orca-shortcuts.md) · ${shortcutModifiers}+割り当てキー(${shortcut.apps.map(({ name, key }) => `${quoted(key)} ${name}`).join(" · ")})`,
  `- Ghosttyのフォント指定 · ${list(ghosttyFonts)}`,
  `- [Chrome拡張の設定](docs/chrome-extensions.md) · ${list(extensionIds)}`,
])}

${details("AIツールと任意の連携", [
  agentGroup,
  "- 任意 · [Blender MCP](docs/blender-mcp.md)、[1PasswordのSSH・Git連携](docs/secrets.md#sshとgitのスイッチ)",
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
