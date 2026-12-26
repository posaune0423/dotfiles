import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkLock, entryProblems, filesProblem, type Lock, LOCK_PATH } from "./app-update-check";

const app = {
  version: "1.9.0",
  url: "https://cdn.zoom.us/prod/1.9.0/App.dmg",
  sha256: "a".repeat(64),
  app: "App.app",
  bins: { app: "Contents/MacOS/app" },
  team: "ABCDE12345",
};
const newer = { ...app, version: "1.10.0", url: "https://cdn.zoom.us/prod/1.10.0/App.dmg", sha256: "b".repeat(64) };
const other = { ...app, app: "Other.app" };
const text = (lock: unknown) => `${JSON.stringify(lock, null, 2)}\n`;
const base = text({ app, other });
const problems = (head: unknown) => checkLock(base, text(head)).problems.join("; ");

describe("the lock", () => {
  test("accepts a newer version of a listed app", () => {
    expect(checkLock(base, text({ app: newer, other }))).toEqual({ changed: ["app"], problems: [] });
  });

  test.each([
    ["a changed team ID", { ...newer, team: "ZZZZZ99999" }, "team ID"],
    ["another host", { ...newer, url: "https://downloads.slack-edge.com/App.dmg" }, "another host"],
    ["a lookalike host", { ...newer, url: "https://cdn.zoom.us.example.com/App.dmg" }, "another host"],
    ["a lower version", { ...newer, version: "1.8.9" }, "does not go up"],
    ["the same version with another file", { ...newer, version: "1.9.0" }, "does not go up"],
    ["another app in the download", { ...newer, app: "Evil.app" }, "more than"],
    ["another command", { ...newer, bins: { ls: "Contents/MacOS/app" } }, "more than"],
    ["a new field", { ...newer, extra: true }, "more than"],
    ["a version with shell characters", { ...newer, version: "2.0$(id)" }, "unexpected form"],
    ["a version that is not text", { ...newer, version: 2 }, "unexpected form"],
    ["a short hash", { ...newer, sha256: "b" }, "SHA-256"],
    ["http", { ...newer, url: "http://cdn.zoom.us/App.dmg" }, "plain https"],
    ["a user name in the URL", { ...newer, url: "https://cdn.zoom.us@example.com/App.dmg" }, "plain https"],
    ["a port", { ...newer, url: "https://cdn.zoom.us:8443/App.dmg" }, "plain https"],
    ["a query", { ...newer, url: "https://cdn.zoom.us/App.dmg?to=x" }, "plain https"],
    ["a missing URL", { ...newer, url: undefined }, "URL is missing"],
  ])("refuses %s", (_, head, reason) => {
    expect(problems({ app: head, other })).toContain(reason);
  });

  test("refuses an added, removed, or renamed app, and no change at all", () => {
    expect(problems({ app: newer, other, added: app })).toContain("added, removed");
    expect(problems({ app: newer })).toContain("added, removed");
    expect(problems({ app: newer, renamed: other })).toContain("added, removed");
    expect(problems({ app, other })).toContain("no app changed");
    expect(problems({ app: null, other })).toContain("not an entry");
  });

  test("one bad app refuses the whole change", () => {
    expect(problems({ app: newer, other: { ...other, team: "ZZZZZ99999" } })).toContain("other: the Apple team ID");
  });

  test("refuses broken JSON and a repeated key", () => {
    expect(checkLock(base, "{").problems).toEqual(["the lock is not JSON"]);
    const repeated = text({ app: newer, other }).replace('"team"', '"team": "ZZZZZ99999",\n    "team"');
    expect(checkLock(base, repeated).problems.join()).toContain("formatted");
  });

  test("on a shared host, the vendor's folder must stay too", () => {
    const from = (url: string) => ({ ...app, url });
    const to = (url: string) => ({ ...newer, url });
    const github = from("https://github.com/acme/app/releases/download/v1/App.dmg");
    expect(entryProblems(github, to("https://github.com/acme/app/releases/download/v2/App.dmg"))).toEqual([]);
    expect(entryProblems(github, to("https://github.com/evil/app/releases/download/v2/App.dmg")).join()).toContain("left github.com");
    expect(entryProblems(github, to("https://github.com/acme/app/releases/download/../../../../evil/App.dmg")).join()).toContain("plain");
    expect(entryProblems(github, to("https://github.com/acme/app/releases/download/%2e%2e/App.dmg")).join()).toContain("plain");
    const shared = from("https://download.todesktop.com/123/App.zip");
    expect(entryProblems(shared, to("https://download.todesktop.com/456/App.zip")).join()).toContain("left download.todesktop.com/123");
    const unknown = from("https://bucket.example.com/App.zip");
    expect(entryProblems(unknown, to("https://bucket.example.com/App2.zip")).join()).toContain("not a known download host");
  });

  test("every app in the real lock is on a known host", () => {
    const lock = JSON.parse(readFileSync(join(import.meta.dir, "..", LOCK_PATH), "utf8")) as Lock;
    const refused = Object.entries(lock).flatMap(([name, entry]) =>
      entryProblems(entry, { ...entry, version: `9${entry.version}` }).map((problem) => `${name}: ${problem}`),
    );
    expect(refused).toEqual([]);
  });
});

test("the file list must be the lock alone", () => {
  const line = `:100644 100644 abc def M\0${LOCK_PATH}\0`;
  expect(filesProblem(line)).toBeUndefined();
  expect(filesProblem(`${line}:100644 100644 abc def M\0flake.nix\0`)).toBeDefined();
  expect(filesProblem(line.replace("100644 abc", "120000 abc"))).toBeDefined();
  expect(filesProblem("")).toBeDefined();
});

describe("the command, on real commits", () => {
  let repo: string;
  let start: string;
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(
      ["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args],
      { cwd: repo },
    );
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    return result.stdout.toString().trim();
  };
  const commit = (change: () => void) => {
    git("checkout", "-qf", "--detach", start);
    change();
    git("add", "-A");
    git("commit", "-qm", "x");
    return git("rev-parse", "HEAD");
  };
  const check = (...args: string[]) => {
    const { exitCode, stdout, stderr } = Bun.spawnSync([process.execPath, join(import.meta.dir, "app-update-check.ts"), ...args], { cwd: repo });
    return { exitCode, stdout: stdout.toString(), stderr: stderr.toString() };
  };
  const put = (value: string) => writeFileSync(join(repo, LOCK_PATH), value);

  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "app-update-check-"));
    git("init", "-q");
    mkdirSync(join(repo, "nix/packages"), { recursive: true });
    put(base);
    git("add", "-A");
    git("commit", "-qm", "base");
    start = git("rev-parse", "HEAD");
  });
  afterAll(() => rmSync(repo, { recursive: true }));

  test("names the changed app", () => {
    expect(check(start, commit(() => put(text({ app: newer, other }))))).toMatchObject({ exitCode: 0, stdout: "app\n" });
  });

  test("refuses any other file, a changed mode, a second commit, and missing arguments", () => {
    const withFile = commit(() => {
      put(text({ app: newer, other }));
      writeFileSync(join(repo, "flake.nix"), "{}");
    });
    expect(check(start, withFile)).toMatchObject({ exitCode: 1, stdout: "" });
    const withMode = commit(() => {
      put(text({ app: newer, other }));
      chmodSync(join(repo, LOCK_PATH), 0o755);
    });
    expect(check(start, withMode).exitCode).toBe(1);
    const first = commit(() => put(text({ app: newer, other })));
    git("commit", "-q", "--allow-empty", "-m", "second");
    const second = git("rev-parse", "HEAD");
    expect(check(start, second).stderr).toContain("not one commit");
    expect(check(first, second).exitCode).toBe(1);
    expect(check().exitCode).toBe(1);
    expect(check(start, "0".repeat(40)).exitCode).toBe(1);
  });
});
