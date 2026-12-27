import { afterEach, beforeEach, expect, test } from "bun:test";
import { chmodSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Config, createApplier, type Deps, realDeps } from "./app-apply";
import type { App } from "./nix-bump";

const entry = (version: string, change: Partial<App> = {}): App => ({
  version,
  url: `https://cdn.zoom.us/prod/${version}/App.dmg`,
  sha256: "a".repeat(64),
  app: "App.app",
  bins: { tool: "Contents/MacOS/tool" },
  team: "ABCDE12345",
  ...change,
});

let root: string;
let offered: unknown;
let running: string[];
let logs: string[];
let notices: string[];
let builds: string[];
let deps: Deps;
let config: Config;
const app = () => join(root, "Apps/App.app");
const onDisk = () => readFileSync(join(app(), "Contents/version"), "utf8");
const applier = () => createApplier(config, { target: join(root, "Apps"), state: join(root, "state"), bin: join(root, "bin") }, deps);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "app-apply-"));
  offered = { app: entry("1.0.0") };
  [running, logs, notices, builds] = [[], [], [], []];
  config = { names: ["app"], trusted: { app: entry("1.0.0") }, lockUrl: "https://example.com/apps.json" };
  deps = {
    fetchText: async () => JSON.stringify(offered),
    build(name, { version, app: bundle }) {
      builds.push(version);
      const out = join(root, "store", `${name}-${version}`);
      if (!existsSync(out)) {
        const contents = join(out, "Applications", bundle, "Contents");
        mkdirSync(contents, { recursive: true });
        writeFileSync(join(contents, "version"), version);
        for (const path of [join(contents, "version"), contents, join(contents, "..")]) utimesSync(path, 1, 1);
        chmodSync(contents, 0o555);
        chmodSync(join(contents, ".."), 0o555);
      }
      return out;
    },
    verify: () => {},
    sameIdentity: () => true,
    bundleVersion: (bundle) => readFileSync(join(bundle, "Contents/version"), "utf8"),
    copy: (from, to) => cpSync(from, to, { recursive: true, preserveTimestamps: true }),
    touch: realDeps("", "").touch,
    running: () => running,
    notify: (text) => void notices.push(text),
    log: (text) => void logs.push(text),
  };
});
afterEach(() => void Bun.spawnSync(["sh", "-c", 'chmod -R u+w "$1" && rm -r "$1"', "sh", root]));

test("installs, updates, and is quiet when nothing is new", async () => {
  expect(await applier().apply()).toEqual({ app: "applied" });
  expect(onDisk()).toBe("1.0.0");
  offered = { app: entry("1.1.0") };
  expect(await applier().apply()).toEqual({ app: "applied" });
  expect(onDisk()).toBe("1.1.0");
  expect(await applier().apply()).toEqual({ app: "current" });
  expect(builds).toEqual(["1.0.0", "1.1.0"]);
});

test("leaves the folder and the app read-only, and links the command", async () => {
  await applier().apply();
  expect(statSync(join(root, "Apps")).mode & 0o222).toBe(0);
  expect(statSync(app()).mode & 0o222).toBe(0);
  expect(lstatSync(join(root, "bin/tool")).isSymbolicLink()).toBe(true);
});

test("does not replace a command that is something else", async () => {
  mkdirSync(join(root, "bin"));
  symlinkSync("/usr/bin/true", join(root, "bin/tool"));
  await applier().apply();
  expect(logs.join()).toContain("not linking tool");
});

test.each([
  ["another team", entry("2.0.0", { team: "ZZZZZ99999" })],
  ["another host", entry("2.0.0", { url: "https://evil.example.com/App.dmg" })],
  ["another app", entry("2.0.0", { app: "Evil.app" })],
  ["another command", entry("2.0.0", { bins: { ls: "Contents/MacOS/tool" } })],
  ["a lower version", entry("0.9.0")],
  ["nothing", undefined],
])("a repository that offers %s changes nothing", async (_, bad) => {
  await applier().apply();
  offered = { app: bad, extra: entry("1.0.0") };
  expect(await applier().apply()).toEqual({ app: "failed" });
  expect(onDisk()).toBe("1.0.0");
  expect(builds).toEqual(["1.0.0"]);
});

test("waits for a running app, says so once, and applies after it quits", async () => {
  await applier().apply();
  offered = { app: entry("1.1.0") };
  running = [`${app()}/Contents/MacOS/App`];
  expect(await applier().apply()).toEqual({ app: "waiting" });
  expect(await applier().apply()).toEqual({ app: "waiting" });
  expect(onDisk()).toBe("1.0.0");
  expect(notices).toHaveLength(1);
  running = [];
  expect(await applier().apply()).toEqual({ app: "applied" });
  expect(onDisk()).toBe("1.1.0");
});

test("rolls back, stays there, and moves on with a later version", async () => {
  await applier().apply();
  offered = { app: entry("1.1.0") };
  await applier().apply();
  await applier().rollback("app");
  expect(onDisk()).toBe("1.0.0");
  expect(await applier().apply()).toEqual({ app: "held" });
  offered = { app: entry("1.2.0") };
  expect(await applier().apply()).toEqual({ app: "applied" });
  expect(onDisk()).toBe("1.2.0");
});

test("the app never keeps the 1970 time of the Nix store, also after a rollback", async () => {
  const oldest = () => Math.min(...[app(), join(app(), "Contents"), join(app(), "Contents/version")].map((path) => statSync(path).mtimeMs));
  const start = Date.now() - 1000;
  await applier().apply();
  expect(oldest()).toBeGreaterThan(start);
  offered = { app: entry("1.1.0") };
  await applier().apply();
  expect(oldest()).toBeGreaterThan(start);
  await Bun.sleep(20);
  const rollback = Date.now();
  await applier().rollback("app");
  expect(onDisk()).toBe("1.0.0");
  expect(oldest()).toBeGreaterThanOrEqual(rollback - 1);
});

test("resume takes the version again that was rolled back", async () => {
  await applier().apply();
  offered = { app: entry("1.1.0") };
  await applier().apply();
  await applier().rollback("app");
  await expect(applier().rollback("app")).rejects.toThrow("no earlier version");
  await applier().resume("app");
  expect(await applier().apply()).toEqual({ app: "applied" });
  expect(onDisk()).toBe("1.1.0");
});

test("a failed build, copy, or signature keeps the current app", async () => {
  await applier().apply();
  offered = { app: entry("1.1.0") };
  const fail = () => {
    throw new Error("no");
  };
  for (const broken of [{ build: fail }, { copy: fail }, { verify: fail }]) {
    const good = deps;
    deps = { ...deps, ...broken };
    expect(await applier().apply()).toEqual({ app: "failed" });
    expect(onDisk()).toBe("1.0.0");
    deps = good;
  }
  expect(await applier().apply()).toEqual({ app: "applied" });
});

test("a new code identity needs a person", async () => {
  await applier().apply();
  offered = { app: entry("1.1.0") };
  deps.sameIdentity = () => false;
  expect(await applier().apply()).toEqual({ app: "failed" });
  expect(onDisk()).toBe("1.0.0");
  expect(await applier().apply({ acceptNewIdentity: "app" })).toEqual({ app: "applied" });
});

test("does not go back when the app updated itself further", async () => {
  await applier().apply();
  chmodSync(join(app(), "Contents/version"), 0o644);
  writeFileSync(join(app(), "Contents/version"), "1.5.0");
  offered = { app: entry("1.1.0") };
  expect(await applier().apply()).toEqual({ app: "current" });
  expect(onDisk()).toBe("1.5.0");
});

test("does not take over an app that something else put there", async () => {
  mkdirSync(app(), { recursive: true });
  expect(await applier().apply()).toEqual({ app: "failed" });
  expect(logs.join()).toContain("was not put there");
});

test("restores the app when a run was killed in the middle of the swap", async () => {
  await applier().apply();
  offered = { app: entry("1.1.0") };
  chmodSync(join(root, "Apps"), 0o755);
  chmodSync(app(), 0o755);
  mkdirSync(join(root, "state/previous/app"), { recursive: true });
  Bun.spawnSync(["mv", app(), join(root, "state/previous/app/App.app")]);
  deps.build = () => {
    throw new Error("offline");
  };
  expect(await applier().apply()).toEqual({ app: "failed" });
  expect(onDisk()).toBe("1.0.0");
});

test("without a network it reports a failure and keeps the apps; without apps it does nothing", async () => {
  await applier().apply();
  deps.fetchText = () => Promise.reject(new Error("offline"));
  expect(await applier().apply()).toEqual({ app: "failed" });
  expect(onDisk()).toBe("1.0.0");
  config.names = [];
  expect(await applier().apply()).toEqual({});
});
