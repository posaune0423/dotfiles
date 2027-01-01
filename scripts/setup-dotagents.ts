import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { isDeepStrictEqual } from "node:util";

const [mode, checkout, source = checkout, dependencies] = process.argv.slice(2);
if (!process.env.HOME || !checkout || !source || !["--check-targets", "--check", "--link"].includes(mode) ||
    (mode === "--check" && !dependencies)) {
  throw new Error("usage: bun scripts/setup-dotagents.ts --check-targets|--check|--link <checkout> [source] [clean install]");
}
const home = resolve(process.env.HOME);

const links = new Map([
  [".agents/skills", "skills"],
  [".agents/commands", "commands"],
  [".agents/rules", "rules"],
  [".claude/skills", "skills"],
  [".claude/rules", "rules"],
  [".claude/CLAUDE.md", "claude/CLAUDE.md"],
  [".claude/agents", "claude/agents"],
  [".claude/hooks", "claude/hooks"],
  [".codex/rules", "rules"],
  [".codex/AGENTS.md", "codex/AGENTS.md"],
  [".codex/agents", "codex/agents"],
  [".codex/hooks", "codex/hooks"],
  [".codex/hooks.json", "codex/hooks.json"],
]);

function stat(path: string) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function sameDependencies(actual: string, expected: string): boolean {
  const actualStat = stat(actual);
  const expectedStat = stat(expected);
  if (!actualStat || !expectedStat) return false;
  if (expectedStat.isSymbolicLink()) return actualStat.isSymbolicLink() && readlinkSync(actual) === readlinkSync(expected);
  if (expectedStat.isFile()) {
    return actualStat.isFile() && (actualStat.mode & 0o111) === (expectedStat.mode & 0o111) &&
      readFileSync(actual).equals(readFileSync(expected));
  }
  if (!expectedStat.isDirectory() || !actualStat.isDirectory()) return false;
  const names = readdirSync(expected);
  return readdirSync(actual).length === names.length &&
    names.every((name) => sameDependencies(join(actual, name), join(expected, name)));
}

function checkNestedDependencies(directory: string, isRoot = true): void {
  const modulesPath = join(directory, "node_modules");
  // Probe the same path the runtime resolves, including on case-insensitive volumes.
  const modules = stat(modulesPath);
  if (!isRoot && modules) {
    throw new Error(`dotagents has unverified nested node_modules at ${modulesPath}. Move it aside and retry.`);
  }
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === ".git") continue;
    const path = join(directory, entry.name);
    if (modules) {
      const info = stat(path);
      if (info?.dev === modules.dev && info.ino === modules.ino) continue;
    }
    checkNestedDependencies(path, false);
  }
}

function checkParent(path: string) {
  let parent = dirname(path);
  while (parent !== home) {
    const info = stat(parent);
    if (info && !info.isDirectory()) throw new Error(`cannot use ${parent} as a setup directory`);
    parent = dirname(parent);
  }
}

const homePath = (name: string) => join(home, name);
const isOurLink = (path: string, target: string) =>
  stat(path)?.isSymbolicLink() === true && resolve(dirname(path), readlinkSync(path)) === target;
const conflict = (path: string) => { throw new Error(`dotagents setup stopped at existing ${path}`); };

// Only a bot declared by dotagents and present on this machine receives skills.
const botRoot = homePath(".orca/bots");
if (stat(botRoot)?.isDirectory()) {
  checkParent(join(botRoot, "bot.json"));
  const manifest: { bots: { id: string; skills: { name: string }[] }[] } =
    JSON.parse(readFileSync(join(source, "bots/manifest.json"), "utf8"));
  const localBots = new Set<string>();
  for (const folder of readdirSync(botRoot, { withFileTypes: true })) {
    const config = join(botRoot, folder.name, "bot.json");
    if (!folder.isDirectory() || !stat(config)?.isFile()) continue;
    const { id } = JSON.parse(readFileSync(config, "utf8"));
    const bot = manifest.bots.find((entry) => entry.id === id);
    if (!bot) continue;
    if (localBots.has(id)) throw new Error("more than one local Orca bot home matches a declared bot");
    localBots.add(id);
    for (const { name } of bot.skills) {
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) throw new Error("invalid dotagents bot skill name");
      for (const folderName of ["skills", ".agents/skills", ".claude/skills"]) {
        links.set(`.orca/bots/${folder.name}/${folderName}/${name}`, `bots/skills/${name}`);
      }
    }
  }
}

const settings = homePath(".claude/settings.json");
type ClaudeHookGroup = { matcher?: string; hooks: { type: string; command?: string }[] };
type ClaudeSettings = { hooks?: Record<string, ClaudeHookGroup[]> };
const template: ClaudeSettings = JSON.parse(readFileSync(join(source, "claude/settings.template.json"), "utf8"));
if (!Array.isArray(template.hooks?.PreToolUse) || !template.hooks.PreToolUse.length) {
  throw new Error("the pinned dotagents checkout has no Claude Code hook registration");
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

const codexPath = join(source, "codex/hooks.json");
const codex: unknown = JSON.parse(readFileSync(codexPath, "utf8"));
const codexHooks = isObject(codex) && codex.hooks;
if (!isObject(codexHooks) || !Array.isArray(codexHooks.PreToolUse) || !codexHooks.PreToolUse.length) {
  throw new Error("the pinned dotagents checkout has no Codex hook registration");
}
const invalidCodexHook = (path: string, expected: string) => new Error(`${codexPath}: ${path} must be ${expected}`);
for (const [event, groups] of Object.entries(codexHooks)) {
  const eventPath = `hooks.${event}`;
  if (!Array.isArray(groups)) throw invalidCodexHook(eventPath, "an array");
  for (const [groupIndex, group] of groups.entries()) {
    const groupPath = `${eventPath}[${groupIndex}]`;
    if (!isObject(group)) throw invalidCodexHook(groupPath, "an object");
    if (group.hooks === undefined) continue;
    if (!Array.isArray(group.hooks)) throw invalidCodexHook(`${groupPath}.hooks`, "an array");
    for (const [hookIndex, hook] of group.hooks.entries()) {
      const hookPath = `${groupPath}.hooks[${hookIndex}]`;
      if (!isObject(hook)) throw invalidCodexHook(hookPath, "an object");
      if (typeof hook.type !== "string") throw invalidCodexHook(`${hookPath}.type`, "a string");
      if (hook.type === "command" && typeof hook.command !== "string") {
        throw invalidCodexHook(`${hookPath}.command`, "a string");
      }
    }
  }
}
// Do not import machine defaults, plugin marketplaces, or permission policy.
const hookSettings = JSON.stringify({ hooks: template.hooks }, null, 2) + "\n";
checkParent(settings);
const settingsStat = stat(settings);
if (settingsStat) {
  if (!settingsStat.isFile()) conflict(settings);
  let current: ClaudeSettings | null;
  try {
    current = JSON.parse(readFileSync(settings, "utf8"));
  } catch {
    throw new Error(`Claude Code settings at ${settings} could not be read as JSON. Fix the file and retry. The file was left as-is.`);
  }
  for (const [event, groups] of Object.entries(template.hooks!)) {
    const registered = current?.hooks?.[event];
    for (const { matcher, hooks } of groups) {
      const matching = Array.isArray(registered) ? registered.flatMap((group) =>
        group && group.matcher === matcher && Array.isArray(group.hooks) ? group.hooks : []) : [];
      for (const hook of hooks) {
        if (matching.some((candidate) => isDeepStrictEqual(candidate, hook))) continue;
        throw new Error(`Claude Code settings at ${settings} have a missing or changed ${event} hook (matcher ${JSON.stringify(matcher ?? "")}, ${hook.command ?? hook.type}). Restore that hook from claude/settings.template.json in the pinned dotagents commit shown in the setup plan and retry. The file was left as-is.`);
      }
    }
  }
}

for (const [name, relative] of links) {
  const destination = homePath(name);
  const target = join(checkout, relative);
  checkParent(destination);
  if (!existsSync(join(source, relative))) throw new Error(`the pinned dotagents checkout is missing ${relative}`);
  if (stat(destination) && !isOurLink(destination, target)) conflict(destination);
}

if (mode === "--check") {
  checkNestedDependencies(source);
  const modules = join(source, "node_modules");
  if (!stat(modules)?.isDirectory() ||
      (source !== dependencies && !sameDependencies(modules, join(dependencies!, "node_modules")))) {
    throw new Error("dotagents dependencies differ from a clean install. Move node_modules aside, run bun install --frozen-lockfile --ignore-scripts in that checkout, and retry.");
  }
  const result = Bun.spawnSync([process.execPath, "--config=/dev/null", "--no-env-file", "--no-install", join(source, "claude/hooks/fix-ja-typography.ts"), "codex"], {
    cwd: source,
    stdin: "ignore",
    stderr: "inherit",
  });
  if (result.exitCode !== 0) throw new Error("dotagents hook dependencies are missing. Run bun install in that checkout.");
}

if (mode === "--link") {
  for (const [name, relative] of links) {
    const destination = homePath(name);
    const target = join(checkout, relative);
    if (isOurLink(destination, target)) continue;
    checkParent(destination);
    mkdirSync(dirname(destination), { recursive: true });
    symlinkSync(target, destination);
  }
  if (!settingsStat) {
    checkParent(settings);
    mkdirSync(dirname(settings), { recursive: true });
    writeFileSync(settings, hookSettings, { flag: "wx", mode: 0o600 });
  }
}
