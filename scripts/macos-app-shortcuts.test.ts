import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseProfile, preferenceFor, registeredBundlePaths, serviceFor } from "./macos-app-shortcut-workflow";
import { applyChanges, reconcile, writeWorkflow } from "./macos-app-shortcuts";

const finder = { name: "Finder", bundle_id: "com.apple.finder", key: "I" };
const missing = { name: "Missing App", bundle_id: "example.identifier.uninstalled", key: "M" };
// Finder record captured from pbs -dump_pboard, with the home path anonymized.
const capturedFinderPath = "/Users/example/Library/Services/Dotfiles Switch to Finder.workflow";
const capturedPbsDump = `(
        {
        NSBackgroundColorName = background;
        NSBundlePath = "${capturedFinderPath}";
        NSIconName = NSActionTemplate;
        NSKeyEquivalent =         {
        };
        NSMenuItem =         {
            default = "Dotfiles Switch to Finder";
        };
        NSMessage = runWorkflowAsService;
        NSRequiredContext =         {
        };
    }
)`;

test("reads registered bundle paths from the pbs dump", () => {
  expect([...registeredBundlePaths(capturedPbsDump)]).toEqual([capturedFinderPath]);
  const withoutBundle = capturedPbsDump.replace(`NSBundlePath = "${capturedFinderPath}";`, "");
  expect(registeredBundlePaths(withoutBundle).size).toBe(0);
  const escaped = capturedPbsDump.replace("/Users/example", String.raw`/Users/ex\U00e4mple`);
  expect([...registeredBundlePaths(escaped)]).toEqual([capturedFinderPath.replace("example", "exämple")]);
});

const entry = (app: typeof finder) => `[[apps]]
name = "${app.name}"
bundle_id = "${app.bundle_id}"
key = "${app.key}"
`;

test("normalizes letters and rejects duplicate assignments regardless of case", () => {
  expect(parseProfile(entry({ ...finder, key: "i" }))).toEqual([finder]);
  expect(() => parseProfile(entry(finder) + entry({ ...missing, key: "i" }))).toThrow("Duplicate key: I");
  expect(() => parseProfile(entry(finder) + entry({ ...missing, name: "finder" }))).toThrow("Duplicate name");
  expect(() => parseProfile(entry(finder) + entry({ ...missing, bundle_id: "com.Apple.Finder" }))).toThrow("Duplicate bundle_id");
});

test("rejects reserved combinations, nonletters, malformed profiles and unsafe names or bundle IDs", () => {
  expect(() => parseProfile(entry({ ...finder, key: "." }))).toThrow("reserved for sysdiagnose");
  for (const key of ["", "AB", "2", "F1", "+", " ", "Tab", "⇥", "→", "é"]) {
    expect(() => parseProfile(entry({ ...finder, key }))).toThrow("one ASCII letter");
  }
  for (const source of ["", "apps = []", "apps = 'Finder'", entry(finder) + 'other = "x"']) {
    expect(() => parseProfile(source)).toThrow();
  }
  expect(() => parseProfile(entry({ ...finder, name: "../Finder" }))).toThrow("invalid name");
  expect(() => parseProfile(entry({ ...finder, bundle_id: "com.apple.finder;whoami" }))).toThrow("invalid bundle_id");
});

let home: string;
let services: string;
let profile: string;
const darwin = process.platform === "darwin";
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "app-shortcuts-test-"));
  services = join(home, "Library/Services");
  profile = join(home, "profile.toml");
  writeFileSync(profile, entry(finder) + entry(missing));
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function cli(...args: string[]) {
  return spawnSync(process.execPath, [
    "--no-env-file", "--no-install", join(import.meta.dir, "macos-app-shortcuts.ts"), ...args, profile,
  ], { encoding: "utf8", env: { ...process.env, HOME: home } });
}

function lintAndRead(path: string) {
  const lint = spawnSync("/usr/bin/plutil", ["-lint", "--", path], { encoding: "utf8" });
  expect(lint.stdout).toContain("OK");
  expect(lint.status).toBe(0);
  const json = spawnSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", path], { encoding: "utf8" });
  expect(json.status).toBe(0);
  return JSON.parse(json.stdout);
}

const { directory, preference } = serviceFor(finder);
function fixturePreferences(entries: string, path = join(home, "Library/Preferences/pbs.plist")) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>NSServicesStatus</key><dict>${entries}</dict></dict></plist>`);
  return path;
}

test("prints stable versioned app mappings that change when the declaration is edited", () => {
  const first = cli("table");
  expect(first.status).toBe(0);
  expect(first.stdout).toMatch(/^App shortcuts [a-f0-9]{8}\n⌃⌥⇧⌘\+I → Finder\n⌃⌥⇧⌘\+M → Missing App\n$/);
  expect(cli("table").stdout).toBe(first.stdout);
  writeFileSync(profile, entry({ ...finder, key: "F" }) + entry(missing));
  const second = cli("table").stdout;
  expect(second.split("\n")[0]).not.toBe(first.stdout.split("\n")[0]);
  expect(second).toContain("⌃⌥⇧⌘+F → Finder");
});

test.skipIf(!darwin)("generates valid no-input Automator and pbs plists, and re-applies the workflow", () => {
  mkdirSync(services, { recursive: true });
  writeWorkflow(services, finder);
  const contents = join(services, directory, "Contents");
  const info = lintAndRead(join(contents, "Info.plist"));
  expect(info.NSServices).toEqual([{
    NSMenuItem: { default: "Dotfiles Switch to Finder" },
    NSBackgroundColorName: "background",
    NSIconName: "NSActionTemplate",
    NSMessage: "runWorkflowAsService",
    NSRequiredContext: {},
  }]);
  const documentPath = join(contents, "document.wflow");
  const document = lintAndRead(documentPath);
  expect(document.workflowMetaData).toMatchObject({
    serviceInputTypeIdentifier: "com.apple.Automator.nothing",
    serviceOutputTypeIdentifier: "com.apple.Automator.nothing",
    workflowTypeIdentifier: "com.apple.Automator.servicesMenu",
  });
  expect(document.actions).toHaveLength(1);
  expect(document.actions[0].action).toMatchObject({
    BundleIdentifier: "com.apple.RunShellScript",
    ActionParameters: { COMMAND_STRING: "/usr/bin/open -b com.apple.finder", shell: "/bin/sh" },
  });
  const prefs = lintAndRead(fixturePreferences(`<key>${preference}</key>${preferenceFor(finder)}`));
  expect(prefs.NSServicesStatus["(null) - Dotfiles Switch to Finder - runWorkflowAsService"]).toEqual({
    key_equivalent: "^~$@i",
    enabled_services_menu: true,
    presentation_modes: { ServicesMenu: true },
  });

  const original = readFileSync(documentPath, "utf8");
  writeFileSync(documentPath, "<plist version=\"1.0\"><dict/></plist>");
  expect(cli("status").stdout).toContain("Finder: workflow=drift");
  writeWorkflow(services, finder);
  expect(readFileSync(documentPath, "utf8")).toBe(original);
  fixturePreferences(
    `<key>${preference}</key>${preferenceFor(finder)}
<key>(null) - Dotfiles Switch to Retired - runWorkflowAsService</key>
<dict><key>presentation_modes</key><dict><key>ServicesMenu</key><true/></dict></dict>`,
  );
  const unregistered = cli("status");
  expect(unregistered.stdout).toContain("Finder: workflow=ok, registration=unregistered");
  expect(unregistered.status).toBe(1);
});

test.skipIf(!darwin)("status and dry-run use the temporary home and skip missing apps", () => {
  const status = cli("status");
  expect(status.status).toBe(1);
  expect(status.stdout).toContain("Finder: workflow=missing, registration=unregistered, pbs=<unset>");
  expect(status.stdout).toContain("app not installed");
  const dryRun = cli("--dry-run", "apply");
  expect(dryRun.status).toBe(0);
  expect(dryRun.stdout).toContain(`Would write ${join(services, directory)}`);
  expect(dryRun.stdout).toContain(`NSServicesStatus[${preference}] = ^~$@i`);
  expect(dryRun.stdout).toMatch(/pbs -flush\n.*pbs -update/);
  expect(dryRun.stdout).not.toContain("Missing App");
  expect(dryRun.stderr).toContain("Skipping Missing App");
  expect(existsSync(services)).toBe(false);
  expect(existsSync(join(home, "Library/Preferences/pbs.plist"))).toBe(false);
  expect(readFileSync(profile, "utf8")).toBe(entry(finder) + entry(missing));
});

test.skipIf(!darwin)("status and apply planning require registration at the managed workflow path", () => {
  mkdirSync(services, { recursive: true });
  writeWorkflow(services, finder);
  fixturePreferences(`<key>${preference}</key>${preferenceFor(finder)}`);
  const registered = (args: string[]) => {
    expect(args).toEqual(["/System/Library/CoreServices/pbs", "-dump_pboard"]);
    return capturedPbsDump.replace(capturedFinderPath, join(services, directory));
  };
  const otherHome = () => capturedPbsDump;
  const log = spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(reconcile([finder], "status", home, otherHome)).toBe(1);
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining("registration=unregistered"));
    expect(reconcile([finder], "status", home, registered)).toBe(0);
    expect(log).toHaveBeenLastCalledWith(expect.stringContaining("registration=registered"));

    log.mockClear();
    expect(reconcile([finder], "dry-run", home, otherHome)).toBe(0);
    expect(log.mock.calls.map(([line]) => line)).toEqual([
      "Would run /System/Library/CoreServices/pbs -flush",
      "Would run /System/Library/CoreServices/pbs -update",
    ]);
    log.mockClear();
    expect(reconcile([finder], "dry-run", home, registered)).toBe(0);
    expect(log.mock.calls.map(([line]) => line)).toEqual(["Would run /System/Library/CoreServices/pbs -update"]);
  } finally {
    log.mockRestore();
  }
});

test.skipIf(!darwin)("apply adds only its own preference and surfaces a failed Services refresh", () => {
  const unrelated = "Other Service";
  const file = fixturePreferences(
    `<key>${unrelated}</key><dict><key>key_equivalent</key><string>@x</string></dict>`,
    join(home, "services-fixture.plist"),
  );
  const refreshArgs: string[] = [];
  expect(() => applyChanges(services, [finder], [finder], (args) => {
    if (args[0] === "/usr/bin/defaults") {
      expect(args.slice(1, 3)).toEqual(["write", "pbs"]);
      const write = spawnSync("/usr/bin/defaults", ["write", file, ...args.slice(3)], {
        encoding: "utf8",
        env: { ...process.env, HOME: home },
      });
      if (write.error) throw write.error;
      if (write.status !== 0) throw new Error(write.stderr.trim());
    } else if (args[1] === "-flush") {
      expect(args).toEqual(["/System/Library/CoreServices/pbs", "-flush"]);
      expect(existsSync(join(services, directory, "Contents/document.wflow"))).toBe(true);
      refreshArgs.push(args[1]);
    } else {
      expect(args).toEqual(["/System/Library/CoreServices/pbs", "-update"]);
      expect(existsSync(join(services, directory, "Contents/document.wflow"))).toBe(true);
      expect(lintAndRead(file).NSServicesStatus).toEqual({
        [unrelated]: { key_equivalent: "@x" },
        [preference]: {
          key_equivalent: "^~$@i",
          enabled_services_menu: true,
          presentation_modes: { ServicesMenu: true },
        },
      });
      refreshArgs.push(args[1]);
      throw new Error("pbs refresh failed");
    }
  })).toThrow("pbs refresh failed");
  expect(refreshArgs).toEqual(["-flush", "-update"]);
});

test.skipIf(!darwin)("dry-run skips an uninstalled app with a malformed leftover workflow", () => {
  const contents = join(services, serviceFor(missing).directory, "Contents");
  mkdirSync(contents, { recursive: true });
  const info = join(contents, "Info.plist");
  writeFileSync(info, "<malformed");
  const result = cli("--dry-run", "apply");
  expect(result.status).toBe(0);
  expect(result.stderr).toContain("Skipping Missing App");
  expect(result.stdout).toContain(`Would write ${join(services, directory)}`);
  expect(readFileSync(info, "utf8")).toBe("<malformed");
});

test.skipIf(!darwin)("dry-run rejects an existing Services key conflict without changing preferences", () => {
  const file = fixturePreferences('<key>(null) - Other Service - runWorkflowAsService</key><dict><key>key_equivalent</key><string>@^~I</string></dict>');
  const before = readFileSync(file, "utf8");
  const dryRun = cli("--dry-run", "apply");
  expect(dryRun.status).toBe(1);
  expect(dryRun.stderr).toContain("⌃⌥⇧⌘+I is already assigned to another Service");
  expect(dryRun.stdout).toBe("");
  expect(readFileSync(file, "utf8")).toBe(before);
});

test.skipIf(!darwin)("protects unmarked workflows and symlinks with a managed name", () => {
  const other = join(home, "other");
  mkdirSync(join(other, "Contents"), { recursive: true });
  const info = join(other, "Contents/Info.plist");
  const original = "<plist version=\"1.0\"><dict/></plist>";
  writeFileSync(info, original);
  mkdirSync(services, { recursive: true });
  const link = join(services, directory);
  symlinkSync(other, link);
  expect(() => writeWorkflow(services, finder)).toThrow("unmanaged");
  expect(cli("--dry-run", "apply").status).toBe(1);
  rmSync(link);
  mkdirSync(join(link, "Contents"), { recursive: true });
  writeFileSync(join(link, "Contents/Info.plist"), original);
  expect(() => writeWorkflow(services, finder)).toThrow("unmanaged");
  expect(readFileSync(info, "utf8")).toBe(original);
  expect(readFileSync(join(link, "Contents/Info.plist"), "utf8")).toBe(original);
});
