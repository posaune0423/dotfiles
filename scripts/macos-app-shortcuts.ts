#!/usr/bin/env bun
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, userInfo } from "node:os";
import { join, resolve } from "node:path";
import {
  type AppShortcut,
  isRecord,
  modifiers,
  parseProfile,
  preferenceFor,
  preferencesPrefix,
  registeredBundlePaths,
  serviceFor,
  servicePrefix,
  serviceSuffix,
  shortcutLetter,
  workflowFor,
  workflowMarker,
} from "./macos-app-shortcut-workflow";

const defaultProfile = resolve(import.meta.dir, "../.config/macos/app-shortcuts.toml");
const pbs = "/System/Library/CoreServices/pbs";
const usage = `Usage: bun scripts/macos-app-shortcuts.ts [--dry-run] <command> [profile]

Commands:
  validate         Check the TOML profile
  table            Print the version and key-to-app list
  status           Check workflows, pbs registration and preferences
  --dry-run apply  Show planned changes
  apply            Write managed workflows and refresh Services

Environment:
  MACOS_APP_SHORTCUTS_PROFILE  Profile file (default: .config/macos/app-shortcuts.toml)`;

function command(args: string[]): string {
  const result = spawnSync(args[0], args.slice(1), { encoding: "utf8" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(result.stderr.trim() || result.stdout.trim() || `${args[0]} failed.`);
  }
  return result.stdout;
}

function plistObject(path: string): Record<string, unknown> {
  const value: unknown = JSON.parse(command(["/usr/bin/plutil", "-convert", "json", "-o", "-", path]));
  if (!isRecord(value)) throw new Error(`Expected a plist dictionary at ${path}.`);
  return value;
}

function preferences(home: string): Record<string, unknown> {
  const path = join(home, "Library/Preferences/pbs.plist");
  if (!lstatSync(path, { throwIfNoEntry: false })) return {};
  const { NSServicesStatus } = plistObject(path);
  if (NSServicesStatus === undefined) return {};
  if (!isRecord(NSServicesStatus)) throw new Error("Expected pbs NSServicesStatus to be a dictionary.");
  return NSServicesStatus;
}

function installedApps(apps: AppShortcut[]): Set<string> {
  const script = `
ObjC.import("AppKit");
function run(ids) {
  const workspace = $.NSWorkspace.sharedWorkspace;
  return JSON.stringify(ids.filter(id => !workspace.URLForApplicationWithBundleIdentifier(id).isNil()));
}`;
  return new Set(JSON.parse(command([
    "/usr/bin/osascript", "-l", "JavaScript", "-e", script, ...apps.map((app) => app.bundle_id),
  ])));
}

function workflowState(path: string, app: AppShortcut): "missing" | "blocked" | "drift" | "ok" {
  const directory = lstatSync(path, { throwIfNoEntry: false });
  if (!directory) return "missing";
  const contents = join(path, "Contents");
  if (!directory.isDirectory() ||
      !lstatSync(contents, { throwIfNoEntry: false })?.isDirectory()) return "blocked";
  const info = join(contents, "Info.plist");
  const document = join(contents, "document.wflow");
  const documentStat = lstatSync(document, { throwIfNoEntry: false });
  if (!lstatSync(info, { throwIfNoEntry: false })?.isFile() ||
      (documentStat && !documentStat.isFile())) return "blocked";
  const expected = workflowFor(app);
  const actualInfo = readFileSync(info, "utf8");
  if (actualInfo !== expected["Info.plist"] && plistObject(info)[workflowMarker] !== true) {
    return "blocked";
  }
  return actualInfo === expected["Info.plist"] && documentStat &&
    readFileSync(document, "utf8") === expected["document.wflow"] ? "ok" : "drift";
}

export function writeWorkflow(services: string, app: AppShortcut) {
  const bundle = join(services, serviceFor(app).directory);
  const state = workflowState(bundle, app);
  if (state === "blocked") throw new Error(`Existing workflow is unmanaged: ${bundle}`);
  if (state === "ok") return;
  const temporary = mkdtempSync(join(services, ".dotfiles-app-shortcut-"));
  try {
    for (const [file, contents] of Object.entries(workflowFor(app))) {
      writeFileSync(join(temporary, file), contents);
    }
    const contents = join(bundle, "Contents");
    if (state === "missing") {
      mkdirSync(bundle);
      try {
        renameSync(temporary, contents);
      } catch (error) {
        rmdirSync(bundle);
        throw error;
      }
    } else {
      renameSync(join(temporary, "document.wflow"), join(contents, "document.wflow"));
      renameSync(join(temporary, "Info.plist"), join(contents, "Info.plist"));
    }
  } finally {
    rmSync(temporary, { recursive: true, force: true });
  }
}

function preferenceWriteArgs(updates: AppShortcut[]): string[] {
  // defaults parses a bare key beginning with "(" as an OpenStep plist array.
  const entries = updates.flatMap((app) => [
    JSON.stringify(serviceFor(app).preference),
    preferenceFor(app),
  ]);
  return ["/usr/bin/defaults", "write", "pbs", "NSServicesStatus", "-dict-add", ...entries];
}

function refreshCommands(flush: boolean): string[][] {
  return (flush ? ["-flush", "-update"] : ["-update"]).map((flag) => [pbs, flag]);
}

export function applyChanges(
  services: string,
  workflows: AppShortcut[],
  updates: AppShortcut[],
  run: (args: string[]) => void,
  repairRegistration = false,
) {
  mkdirSync(services, { recursive: true });
  for (const app of workflows) writeWorkflow(services, app);
  if (updates.length) run(preferenceWriteArgs(updates));
  for (const args of refreshCommands(workflows.length > 0 || repairRegistration)) run(args);
}

export function reconcile(
  apps: AppShortcut[],
  mode: "status" | "dry-run" | "apply",
  home = homedir(),
  run = command,
): number {
  if (process.platform !== "darwin") throw new Error("This command requires macOS.");
  if (mode === "apply" && (userInfo().uid === 0 ||
      realpathSync(home) !== realpathSync(userInfo().homedir))) {
    throw new Error("Run apply as the logged-in user with their usual HOME.");
  }
  const services = join(home, "Library/Services");
  const directory = lstatSync(services, { throwIfNoEntry: false });
  if (directory && !directory.isDirectory()) throw new Error(`Expected a real directory: ${services}`);
  const current = preferences(home);
  const installed = installedApps(apps);
  const activePreferences = new Set(
    apps.filter((app) => installed.has(app.bundle_id)).map((app) => serviceFor(app).preference),
  );
  const otherLetters = new Set(Object.entries(current).flatMap(([id, value]) => {
    if (activePreferences.has(id) || !isRecord(value)) return [];
    const key = shortcutLetter(value.key_equivalent);
    return key ? [key] : [];
  }));
  const allServices = apps.map(serviceFor);
  const declaredDirectories = new Set(allServices.map((service) => service.directory));
  const declaredPreferences = new Set(allServices.map((service) => service.preference));
  const stale = [
    ...(directory ? readdirSync(services) : []).filter((name) =>
      name.startsWith(servicePrefix) && name.endsWith(".workflow") && !declaredDirectories.has(name)),
    ...Object.entries(current).filter(([id, value]) =>
      id.startsWith(preferencesPrefix) && id.endsWith(serviceSuffix) && !declaredPreferences.has(id) &&
      isRecord(value) && typeof value.key_equivalent === "string" && value.key_equivalent.length > 0
    ).map(([id]) => id),
  ];
  for (const name of stale) console.warn(`Review leftover service: ${name}`);

  const plannedApps = mode === "status" ? apps : apps.filter((app) => {
    const present = installed.has(app.bundle_id);
    if (!present) console.warn(`Skipping ${app.name}: app not installed (${app.bundle_id}).`);
    return present;
  });
  const plan = plannedApps.map((app) => {
    const service = serviceFor(app);
    const path = join(services, service.directory);
    const workflow = workflowState(path, app);
    const value = current[service.preference];
    const pref = isRecord(value) ? value : {};
    const presentation = isRecord(pref.presentation_modes) ? pref.presentation_modes : {};
    const actualKey = typeof pref.key_equivalent === "string" ? pref.key_equivalent : "<unset>";
    const enabled = pref.enabled_services_menu !== false && pref.enabled_services_menu !== 0 &&
      presentation.ServicesMenu !== false && presentation.ServicesMenu !== 0;
    return {
      app, service, path, workflow, actualKey, enabled,
      installed: installed.has(app.bundle_id),
      conflict: otherLetters.has(app.key),
      updatePreference: shortcutLetter(actualKey) !== app.key || !enabled,
    };
  });
  if (mode === "status") {
    const registered = registeredBundlePaths(run([pbs, "-dump_pboard"]));
    for (const row of plan) {
      const { app, service, path, workflow, actualKey, enabled, conflict } = row;
      const note = [!row.installed && "app not installed", !enabled && "disabled",
        conflict && "key already assigned to another Service"].filter(Boolean).join(", ");
      const registration = registered.has(path) ? "registered" : "unregistered";
      console.log(`${app.name}: workflow=${workflow}, registration=${registration}, pbs=${actualKey} (expected ${service.equivalent})${note ? ` [${note}]` : ""}`);
    }
    return stale.length || plan.some((row) => row.installed &&
      (row.workflow !== "ok" || !registered.has(row.path) || row.updatePreference || row.conflict)) ? 1 : 0;
  }

  const blocked = plan.filter((row) => row.conflict || row.workflow === "blocked");
  if (blocked.length) {
    for (const { app, path, conflict, workflow } of blocked) {
      if (conflict) console.error(`${app.name}: ${modifiers}+${app.key} is already assigned to another Service.`);
      if (workflow === "blocked") console.error(`Existing workflow is unmanaged: ${path}`);
    }
    return 1;
  }
  if (!plan.length) return 0;
  const updates = plan.filter((row) => row.updatePreference);
  const workflows = plan.filter((row) => row.workflow !== "ok");
  const registered = workflows.length ? undefined : registeredBundlePaths(run([pbs, "-dump_pboard"]));
  const repairRegistration = registered !== undefined && plan.some(({ path }) => !registered.has(path));
  if (mode === "dry-run") {
    for (const { app, path } of workflows) console.log(`Would write ${path} -> /usr/bin/open -b ${app.bundle_id}`);
    for (const { service } of updates) console.log(`Would set pbs NSServicesStatus[${service.preference}] = ${service.equivalent} (enabled)`);
    for (const args of refreshCommands(workflows.length > 0 || repairRegistration)) {
      console.log(`Would run ${args.join(" ")}`);
    }
    return 0;
  }

  applyChanges(services, workflows.map(({ app }) => app), updates.map(({ app }) => app), run, repairRegistration);
  console.log("Applied. Reopen affected apps or log out and back in if the Services menu is stale.");
  return 0;
}

function main(args: string[]): number {
  const dryRun = args[0] === "--dry-run";
  if (dryRun) args.shift();
  const [action, profile = process.env.MACOS_APP_SHORTCUTS_PROFILE ?? defaultProfile] = args;
  if (action === "--help" || action === "-h") {
    console.log(usage);
    return 0;
  }
  if (!["validate", "table", "status", "apply"].includes(action) ||
      args.length > 2 || (dryRun && action !== "apply")) {
    console.error(usage);
    return 1;
  }
  const source = readFileSync(resolve(profile), "utf8");
  const apps = parseProfile(source);
  if (action === "validate") console.log(`Valid profile: ${apps.length} apps.`);
  else if (action === "table") {
    const version = createHash("sha256").update(source).digest("hex").slice(0, 8);
    console.log(`App shortcuts ${version}`);
    for (const { name, key } of apps) console.log(`${modifiers}+${key} → ${name}`);
  } else return reconcile(apps, action === "status" ? "status" : dryRun ? "dry-run" : "apply");
  return 0;
}

if (import.meta.main) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
