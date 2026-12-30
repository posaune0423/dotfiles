// Regenerate the public inventory without evaluating host-specific modules or reading HOME.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { appDetails, appName, findApp, toolPurpose } from "./readme-catalog";
import { nixSettings } from "./readme-nix-settings";
import { windowsSettings } from "./readme-windows-settings";
import { generatedSection } from "./setup-release";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const quoted = (line: string) => `\`${line}\``;
const list = (items: string[]) => items.length ? items.map(quoted).join(", ") : "None";

function table(headers: string[], rows: readonly (readonly string[])[]) {
  const line = (cells: readonly string[]) =>
    "| " + cells.map((cell) => cell.replaceAll("|", "\\|")).join(" | ") + " |";
  return [line(headers), line(headers.map(() => "---")), ...rows.map(line)].join("\n");
}

const captures = (text: string, pattern: RegExp) => [...text.matchAll(pattern)].map((match) => match[1]);
const required = (text: string, pattern: RegExp) => {
  const value = pattern.exec(text)?.[1];
  if (value === undefined) throw new Error(`README inventory source no longer matches ${pattern}`);
  return value;
};
const onOff = (value: boolean) => value ? "On" : "Off";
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
const vendorStem = (id: string) => vendor[id].app.replace(/\.app$/, "");
const brew = read(".config/homebrew/Brewfile");
// A deliberate subset of the Brewfile DSL. A whole line must be a literal
// declaration, and a comment may appear after the final value.
const doubleQuoted = String.raw`"([^"\\#]|\\.|#(?!\{))*"`;
const singleQuoted = String.raw`'([^'\\]|\\.)*'`;
const rubyLiteral = `(?:${doubleQuoted}|${singleQuoted}|true|false|nil|[0-9]+|:[a-zA-Z_][a-zA-Z0-9_]*)`;
const optionValue = `(?:${rubyLiteral}|\\[\\s*(?:${rubyLiteral}(?:\\s*,\\s*${rubyLiteral})*)?\\s*\\])`;
const option = `,[ \\t]*[a-zA-Z_][a-zA-Z0-9_]*:[ \\t]*${optionValue}`;
const trailing = "[ \\t]*(?:#.*)?$";
const brewDeclaration = new RegExp(
  `^(?:(?:tap|brew|cask) "[\\w.+@/-]+"(?:${option})*|mas "(?:[^"\\\\#]|#(?!\\{))+",[ \\t]*id:[ \\t]*[0-9]+)${trailing}`,
);
const unsupportedBrew = brew.split("\n").filter((line) => !/^\s*(?:#|$)/.test(line) && !brewDeclaration.test(line));
if (unsupportedBrew.length) throw new Error(`README inventory cannot read Brewfile declarations: ${unsupportedBrew.join(", ")}`);
const brewApps = captures(brew, /^cask "([^"]+)"/gm);
const brewTools = captures(brew, /^brew "([^"]+)"/gm);
const storeApps = captures(brew, /^mas "([^"]+)",/gm);
const seeds = Object.keys(JSON.parse(read("nix/packages/seeds.json")));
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
    const command = name === "ffmpeg-patched" ? "ffmpeg" : name;
    names.push(python ? "python3 + pip" : command.replace(/^(?:dotfiles\.|_)/, ""));
    remaining = remaining.slice(match[0].length).trimStart();
  }
  return names;
}
const toolGroups = [...tools.matchAll(toolGroup)].map(([, group, entries]) => ({ group, names: toolNames(entries) }));
const appleSiliconTools = toolNames(appleSilicon);
const linuxToolsPath = "nix/linux-tools.nix";
const linuxLines = new Map<string, number>();
const linux = nixSettings(read(linuxToolsPath), linuxToolsPath, "pkgs-function", linuxLines);
function macOnlyTools() {
  const scope = "macOnly";
  const tools = new Map<string, string>();
  const location = (key: string) => `${linuxToolsPath}:${linuxLines.get(key) ?? 1}`;
  for (const [key, value] of linux) {
    if (key === scope && value !== "{}") {
      throw new Error(`README inventory expected a literal ${scope} set in ${location(key)}`);
    }
    if (!key.startsWith(scope + ".")) continue;
    const name = key.slice(scope.length + 1);
    const purpose = value.match(/^"([^"\\$]*)"$/)?.[1].trim();
    if (!/^[a-zA-Z_][\w'-]*$/.test(name) || purpose === undefined) {
      throw new Error(`README inventory expected a literal reason for ${key} in ${location(key)}`);
    }
    if (!purpose) throw new Error(`README inventory missing a tool purpose for ${name} in ${location(key)}`);
    tools.set(name, purpose);
  }
  if (!linux.has(scope) && !tools.size) {
    throw new Error(`README inventory expected ${scope} declarations in ${linuxToolsPath}`);
  }
  return tools;
}
const macOnly = macOnlyTools();
function linuxExtraTools() {
  // Common tools and agent launchers already have their own inventory rows.
  const partition = "lib.partition (lib.meta.availableOn pkgs.stdenv.hostPlatform) (import ./tools.nix pkgs)";
  if (linux.get("let.tools") !== partition) {
    throw new Error(`README inventory expected tools.right in ${linuxToolsPath} to come from nix/tools.nix`);
  }
  const packages = linux.get("available")?.match(/^tools\.right \+\+ \[([^\]]*)\] \+\+ import \.\/modules\/agent-launchers\.nix pkgs$/)?.[1];
  if (packages === undefined) throw new Error(`README inventory cannot read the available packages in ${linuxToolsPath}`);
  const entry = new RegExp(`^pkgs\\.(${packagePath})$`);
  return packages.replace(/\s*\.\s*/g, ".").trim().split(/\s+/).filter(Boolean).map((item) => {
    const name = item.match(entry)?.[1];
    if (!name) throw new Error(`README inventory has an unsupported package in ${linuxToolsPath}: ${item}`);
    return name;
  });
}
const linuxExtra = linuxExtraTools();
const mise = Bun.TOML.parse(read(".config/mise/config.toml")) as {
  settings: { auto_install: boolean; disable_backends: string[]; idiomatic_version_file_enable_tools: string[] };
};
if (typeof mise.settings.auto_install !== "boolean") {
  throw new Error("README inventory expected a boolean for mise auto_install");
}

type WindowsResource = { name: string; type: string; properties?: Record<string, unknown> };
const { resources: windowsResources } = Bun.YAML.parse(read("scripts/windows.winget")) as { resources: WindowsResource[] };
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
const windowsVersions = read("scripts/install-windows.ps1");
const wslVersion = required(windowsVersions, /^\$WslVersion = \[version\]'([\d.]+)'/m);
const ubuntuVersion = required(windowsVersions, /\/ubuntu-([\d.]+)-wsl-arm64\.wsl'/);
// README describes selected defaults. Existing keys outside that summary are explicit so
// a new declaration in these modules needs an inventory decision before it can pass.
const hotKeys = 'dotfiles.defaultEntries."com.apple.symbolichotkeys".AppleSymbolicHotKeys';
const mac = readNixSettings("nix/modules/darwin/defaults.nix", `
  imports assertions assertions.assertion assertions.message system.defaults
  ${hotKeys} ${scopedKeys(hotKeys, '"64" "65"')}
  ${scopedKeys("let", "parse typed typed.int typed.bool typed.bool.true typed.bool.false typed.string setting")}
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
function stageRows() {
  const path = "nix/modules/darwin/default.nix";
  const scope = "options.dotfiles.stages";
  const settings = nixSettings(read(path), path);
  for (const parent of ["options", "options.dotfiles", scope]) {
    if (settings.has(parent) && settings.get(parent) !== "{}") {
      throw new Error(`README inventory expected a literal attribute set for ${parent} in ${path}`);
    }
  }
  const directOption = "lib.mkOption {}";
  const stageCall = new RegExp(`^stage ${nixString}$`);
  const attribute = /^[a-zA-Z_][\w'-]*$/;
  function optionDefault(key: string) {
    const fields = new Set(["type", "default", "description"].map((field) => key + "." + field));
    const unsupported = [...settings.keys()].find((name) => name.startsWith(key + ".") && !fields.has(name));
    if (unsupported) throw new Error(`README inventory cannot derive stage defaults with ${unsupported} in ${path}`);
    const value = settings.get(key + ".default");
    if (settings.get(key + ".type") !== "lib.types.bool" || (value !== "true" && value !== "false")) {
      throw new Error(`README inventory expected a boolean default for ${key} in ${path}`);
    }
    return value === "true";
  }
  const names = new Set([...settings.keys()].filter((key) => key.startsWith(scope + "."))
    .map((key) => key.slice(scope.length + 1).split(".", 1)[0]));
  if (!settings.has(scope) && !names.size) {
    throw new Error(`README inventory expected declarations for ${scope} in ${path}`);
  }
  return [...names].map((name) => {
    const binding = scope + "." + name;
    const value = settings.get(binding);
    if (!attribute.test(name)) throw new Error(`README inventory cannot read stage ${binding} in ${path}`);
    if (value === directOption) return [quoted(name), optionDefault(binding) ? "On by default" : "Opt-in"];
    if (value && stageCall.test(value) && settings.get("let.stage") === "description : " + directOption) {
      return [quoted(name), optionDefault("let.stage") ? "On by default" : "Opt-in"];
    }
    throw new Error(`README inventory cannot read stage ${binding} in ${path}`);
  });
}
const networkProfile = required(read(".config/macos/network/active-profile"), /^([\w-]+)$/m);
const cursorSource = required(read("nix/modules/home/programs/cursor.nix"), /^  dotfiles\.links = links "([^"]+)";$/m);
const cursor = Bun.JSONC.parse(read(cursorSource + "/settings.json")) as Record<string, unknown>;
const cursorSetting = (name: string) => {
  const value = cursor[name];
  if (typeof value !== "string" && typeof value !== "number") {
    throw new Error("README inventory expected a Cursor value for " + name);
  }
  return String(value);
};
const nvim = read(".config/nvim/lua/config/options.lua");
const nvimValue = (name: string) => required(nvim, new RegExp(`^vim\\.opt\\.${name} = ([0-9]+)$`, "m"));
const wezterm = required(read("nix/modules/home/programs/wezterm.nix"),
  /^[ \t]*dotfiles\.links\."\.config\/wezterm" = ("[^"\\$\n]*"|[0-9]+(?:\.[0-9]+)?);[ \t]*$/m).replace(/^"|"$/g, "");
const chromePath = "nix/modules/home/darwin/chrome.nix";
function chromeExtensions() {
  const settings = nixSettings(read(chromePath), chromePath, "literal");
  const chromeScope = "programs.google-chrome";
  checkSettings(chromePath, [...settings.keys()].filter((name) => !name.startsWith("let.")), `
    programs ${chromeScope} ${scopedKeys(chromeScope, "enable package extensions")}
  `);
  for (const scope of ["programs", chromeScope]) {
    if (settings.has(scope) && settings.get(scope) !== "{}") {
      throw new Error(`README inventory expected a literal attribute set for ${scope} in ${chromePath}`);
    }
  }
  const chrome = required(settings.get(chromeScope + ".extensions") ?? "", /^\[([^\]]*)\]$/);
  const literal = String.raw`"([a-p]{32})"|\{\s*id\s*=\s*"([a-p]{32})"\s*;\s*\}`;
  const entry = new RegExp(literal, "g");
  const ids = [...chrome.matchAll(entry)].map(([, id, attributeId]) => id ?? attributeId);
  if (chrome.replace(entry, "").trim()) throw new Error("README inventory has an unsupported Chrome extension declaration");
  return ids;
}
const extensionIds = chromeExtensions();
if (process.argv.includes("--verify-nix")) {
  const evaluated = Bun.spawnSync([
    "nix-instantiate", "--eval", "--strict", "--json", "--expr",
    "{ path }: (import (builtins.toPath path)).programs.google-chrome.extensions",
    "--argstr", "path", fileURLToPath(new URL(chromePath, root)),
  ]);
  if (evaluated.exitCode !== 0) throw new Error(`Nix could not evaluate ${chromePath}: ${evaluated.stderr.toString().trim()}`);
  const entries = JSON.parse(evaluated.stdout.toString()) as (string | { id: string })[];
  const ids = entries.map((entry) => typeof entry === "string" ? entry : entry.id);
  if (JSON.stringify(ids) !== JSON.stringify(extensionIds)) {
    throw new Error("README inventory disagrees with Nix for Chrome extensions");
  }
}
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
const launcherList = required(read("nix/modules/agent-launchers.nix"), /^  \[\n([\s\S]*?)^  \]$/m);
const launcherNames = new Map([["claude", "Claude Code"], ["codex", "Codex"]]);
const agentLaunchers = launcherList.split("\n").filter((line) => line.trim()).map((line) => {
  const command = required(line, /^    "([\w-]+)"$/);
  const name = launcherNames.get(command);
  if (!name) throw new Error(`README inventory has no display name for launcher ${command}`);
  return name;
});
const shortcutModifiers = required(read("scripts/macos-app-shortcut-workflow.ts"), /^export const modifiers = "([^"]+)";$/m);
const appearance = assignment(macDefault, "NSGlobalDomain.AppleInterfaceStyle");
const keyRepeatInterval = Number(keyRepeat("KeyRepeat")) * 15;
const raycastShortcut = raycastKey === "Control-49" ? "Control+Space" : quoted(raycastKey);
const macFonts = nixList(appNix, "fonts");

const appRows = (ids: string[]) => [...new Map(ids.map((id) => {
  const { name, purpose } = appDetails(id);
  return [name, purpose];
}))];
const toolRows = (names: string[]) => names.map((name) => {
  const macPurpose = macOnly.get(name);
  const purpose = (macPurpose ?? toolPurpose(name)).trim();
  if (!purpose) throw new Error(`README inventory missing a tool purpose for ${name}`);
  if (macPurpose === undefined) return [quoted(name), purpose];
  return [quoted(name) + " (Mac)", purpose[0].toUpperCase() + purpose.slice(1)];
});
const macNixRows = [...new Map([
  ...nixList(appNix, "nixpkgs").map((id): [string, string] => {
    const app = findApp(id);
    return app ? [app.name, app.purpose] : [quoted(id), toolPurpose(id)];
  }),
  ...appRows(nixList(appNix, "vendor").map(vendorStem)),
])];
const userApps = nixList(appNix, "user").map((id) => appDetails(vendorStem(id)).name);
const appOptions = new Map<string, string[]>();
for (const [action, names] of [
  ["Seed on first install", seeds.map((id) => appDetails(id).name)],
  ["Update with Nix", userApps],
  ["Start at login", loginApps.map(appName)],
] as const) {
  for (const name of new Set(names)) appOptions.set(name, [...(appOptions.get(name) ?? []), action]);
}
const macSettings = [
  ["Appearance", quoted(appearance)],
  ["Icon style", quoted(assignment(macDefault, "NSGlobalDomain.AppleIconAppearanceTheme"))],
  ["Key repeat delay", (Number(keyRepeat("InitialKeyRepeat")) * 15) + " ms"],
  ["Key repeat interval", keyRepeatInterval + " ms"],
  ["Dock position", quoted(assignment(macDefault, "dock.orientation"))],
  ["Dock auto-hide", nixToggle(macDefault, "dock.autohide")],
  ["Firewall", nixToggle(macSystem, "networking.applicationFirewall.enable")],
  ["Touch ID for sudo", nixToggle(macSystem, "security.pam.services.sudo_local.touchIdAuth")],
  ["Display sleep", display + " min"],
  ["Screen saver", saver + " min"],
  ["Finder hidden files", nixToggle(finder, "AppleShowAllFiles")],
  ["Finder path bar", nixToggle(finder, "ShowPathbar")],
  ["Finder status bar", nixToggle(finder, "ShowStatusBar")],
  ["Finder new window", quoted(assignment(finder, "NewWindowTarget"))],
  ["Screenshot format", quoted(assignment(macDefault, "screencapture.type"))],
  ["Trackpad speed", quoted(assignment(macDefault, 'NSGlobalDomain."com.apple.trackpad.scaling"'))],
  ["Mouse speed", quoted(assignment(macDefault, '".GlobalPreferences"."com.apple.mouse.scaling"'))],
  ["Nix store cleanup", nixToggle(gc, "automatic")],
  ["Nix cleanup schedule", [
    ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][Number(assignment(gc, "interval.Weekday"))],
    assignment(gc, "interval.Hour") + ":" + assignment(gc, "interval.Minute").padStart(2, "0"),
  ].join(" ")],
  ["Nix cleanup options", quoted(assignment(gc, "options"))],
  ...stageRows(),
  ["Network profile", quoted(networkProfile)],
];

const inventory = [
  details("Apps and optional startup", [
    "**Mac via Nix**",
    "",
    table(["Name", "Purpose"], macNixRows),
    "",
    "**Mac via Homebrew**",
    "",
    table(["Name", "Purpose"], appRows([...brewApps, ...brewTools])),
    "",
    "**Mac App Store**",
    "",
    table(["Name", "Purpose"], appRows(storeApps)),
    "",
    ...[...windowsPackages].flatMap(([source, packages]) => [
      "**Windows via " + quoted(source) + "**",
      "",
      table(["Name and package ID", "Purpose"], packages.map((id) => {
        const { name, purpose } = appDetails(id);
        return [name + "<br><sub>" + quoted(id) + "</sub>", purpose];
      })),
      "",
    ]),
    "**Mac opt-ins**",
    "",
    table(["App", "Action"], [...appOptions].map(([name, actions]) => [name, actions.join(", ")])),
    "",
    "See [first-time app placement](docs/seed-apps.md), [automatic app updates](docs/app-updates.md), and [login apps](docs/login-apps.md).",
    ...(userApps.length ? [] : ["", "No apps use automatic Nix updates."]),
  ]),
  details("CLI tools, languages, and mise", [
    "Nix installs these tools on Mac, Linux, and WSL. Platform exceptions are marked.",
    "",
    table(["Tool", "Purpose"], [
      ...[
        ...toolGroups.map(({ group, names }) => [group, names] as const),
        ["Apple silicon only", appleSiliconTools] as const,
        ["Linux and WSL only", linuxExtra] as const,
      ].flatMap(([category, names]) => [
        ["**" + category + "**", ""],
        ...toolRows(names),
      ]),
    ]),
    "",
    table(["Setting", "Value"], [
      ["WSL", wslVersion + " with Ubuntu " + ubuntuVersion],
      ["mise project version files", list(mise.settings.idiomatic_version_file_enable_tools)],
      ["mise automatic install", onOff(mise.settings.auto_install)],
      ["mise disabled backends", list(mise.settings.disable_backends)],
    ]),
    "",
    "[JavaScript and Python version policy](docs/js-python-toolchain.md)",
  ]),
  details("Editors, shells, and terminals", [
    table(["Setting", "Value"], [
      ["Neovim indent", nvimValue("shiftwidth")],
      ["Neovim tab width", nvimValue("tabstop")],
      ["Cursor editor font size", cursorSetting("editor.fontSize")],
      ["Cursor terminal font size", cursorSetting("terminal.integrated.fontSize")],
      ["Cursor terminal profile (Mac)", quoted(cursorSetting("terminal.integrated.defaultProfile.osx"))],
      ["Ghostty theme", quoted(required(ghostty, /^theme = (.+)$/m))],
      ["Ghostty font size", required(ghostty, /^font-size = (\d+)$/m)],
      ["WezTerm config link source", quoted(wezterm)],
      ["NixOS login shell", quoted(nixosShell)],
    ]),
  ]),
  details("OS settings", [
    "**Mac**",
    "",
    table(["Setting", "Value"], macSettings),
    "",
    "**Windows**",
    "",
    table(["Setting", "Value"], windows),
    "",
    "**NixOS**",
    "",
    table(["Setting", "Value"], [
      ["Locale", quoted(assignment(nixos, "i18n.defaultLocale"))],
      ["Firewall", nixToggle(nixos, "networking.firewall.enable")],
      ["SSH server", nixosSsh],
    ]),
  ]),
  details("Shortcuts, fonts, and Chrome extensions", [
    table(["Mac setting", "Value"], [
      ["Raycast shortcut", raycastShortcut],
      ["Caps Lock", list(capsLock)],
      ...karabinerRules.map((rule) => ["Karabiner", rule]),
      ...otherSimpleKeys.map((mapping) => ["Karabiner key", mapping]),
      ...macFonts.map((name) => ["Nix font", quoted(name)]),
      ...ghosttyFonts.map((name) => ["Ghostty font", name]),
      ...(extensionIds.length ? extensionIds.map((id) => ["Chrome extension", quoted(id)]) : [["Chrome extensions", "None"]]),
    ]),
    "",
    "[Optional app shortcuts](docs/orca-shortcuts.md) use " + shortcutModifiers + " plus the listed key.",
    "",
    table(["App", "Key"], shortcut.apps.map(({ name, key }) => [name, quoted(key)])),
    "",
    "[Chrome extension settings](docs/chrome-extensions.md)",
  ]),
  details("AI tools and optional integrations", [
    table(["Tool", "Purpose"], [
      ...agentLaunchers.map((name) => [name, "AI coding agent"]),
      ...(toolGroups.find(({ group }) => group === "Agents")?.names ?? []).map((name) => [quoted(name), toolPurpose(name)]),
      ["[Blender MCP](docs/blender-mcp.md)", "Control Blender from an agent (optional)"],
      ["[1Password SSH and Git](docs/secrets.md#sshとgitのスイッチ)", "Sign in with 1Password (optional)"],
    ]),
  ]),
].join("\n\n");

const readme = read("README.md");
const expected = generatedSection(readme, "INVENTORY", inventory);
if (readme !== expected) {
  if (process.argv.includes("--write")) writeFileSync(new URL("README.md", root), expected);
  else {
    console.error("[fail] README inventory differs from the declarations; run bun scripts/readme-inventory.ts --write");
    process.exitCode = 1;
  }
}
