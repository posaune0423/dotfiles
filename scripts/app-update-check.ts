// Decide whether a change to nix/packages/apps.json may go in without a person.
//
//   bun scripts/app-update-check.ts <base commit> <head commit>
//   bun scripts/app-update-check.ts --files <base lock> <head lock>
//
// Prints the changed apps, or the reasons against it and exits 1. It reads the
// head commit only as data: run this file, and build the apps, from the base.
// scripts/app-apply.ts uses the same rules on the Mac.
import { readFileSync } from "node:fs";
import type { App } from "./nix-bump";
import { compareVersions } from "./nix-bump";

export const LOCK_PATH = "nix/packages/apps.json";
export type Lock = Record<string, App>;

/**
 * Hosts an update may come from, with the number of leading path parts that
 * must stay the same. It is 0 where the vendor owns the whole host. Everyone can
 * publish on the shared ones, so there the vendor's own folder counts as well.
 * An app on a host that is not listed needs a person.
 */
const HOSTS: Record<string, number> = {
  "github.com": 4, // owner/repo/releases/download
  "download.todesktop.com": 1, // the app's ID
  "builds.superwhisper.com": 0,
  "cdn.zoom.us": 0,
  "desktop-release.notion-static.com": 0,
  "desktop.figma.com": 0,
  "download.blender.org": 0,
  "downloads.slack-edge.com": 0,
  "osx.telegram.org": 0,
  "packages.loom.com": 0,
  "stable.dl2.discordapp.net": 0,
  "update.code.visualstudio.com": 0,
};
const MOVING = new Set(["version", "url", "sha256"]);

const parseUrl = (text: string) => (URL.canParse(text) ? new URL(text) : undefined);

function urlProblem(base: string, head: string): string | undefined {
  const [from, to] = [parseUrl(base), parseUrl(head)];
  // Only the normal spelling: no `..`, no user name, port, query, or encoded slash.
  if (!from || !to || to.href !== head || head !== `https://${to.hostname}${to.pathname}` || /%2f|%5c|%2e/i.test(head)) {
    return "the URL is not a plain https URL";
  }
  if (from.hostname !== to.hostname) return `the download moved from ${from.hostname} to another host`;
  const fixed = Object.hasOwn(HOSTS, to.hostname) ? HOSTS[to.hostname] : undefined;
  if (fixed === undefined) return `${to.hostname} is not a known download host`;
  const folder = (url: URL) => url.pathname.split("/").slice(1, 1 + fixed).join("/");
  if (folder(from) !== folder(to)) return `the download left ${to.hostname}/${folder(from)}`;
  return undefined;
}

/** Why `head` is not simply a newer version of `base`; empty when it is. */
export function entryProblems(base: App, head: App): string[] {
  const problems: string[] = [];
  const fields = (entry: App) => Object.entries(entry).filter(([key]) => !MOVING.has(key));
  if (JSON.stringify(fields(base)) !== JSON.stringify(fields(head))) {
    problems.push(base.team === head.team ? "more than version, URL, and SHA-256 changed" : "the Apple team ID changed");
  }
  const { version, url, sha256 } = head;
  if (typeof version !== "string" || !/^\d[0-9A-Za-z.,+_-]{0,63}$/.test(version)) problems.push("the version has an unexpected form");
  else if (compareVersions(version, base.version) <= 0) problems.push(`the version does not go up from ${base.version}`);
  if (typeof sha256 !== "string" || !/^[0-9a-f]{64}$/.test(sha256)) problems.push("the SHA-256 has an unexpected form");
  const problem = typeof url === "string" ? urlProblem(base.url, url) : "the URL is missing";
  if (problem) problems.push(problem);
  return problems;
}

export type Verdict = { changed: string[]; problems: string[] };

export function checkLock(baseText: string, headText: string): Verdict {
  const refuse = (problem: string): Verdict => ({ changed: [], problems: [problem] });
  let [base, head]: [Lock, Lock] = [{}, {}];
  try {
    [base, head] = [JSON.parse(baseText), JSON.parse(headText)];
  } catch {
    return refuse("the lock is not JSON");
  }
  // One spelling only. A repeated key could mean one thing here and another in Nix.
  if (`${JSON.stringify(head, null, 2)}\n` !== headText) return refuse("the lock is not formatted the way nix-bump writes it");
  if (JSON.stringify(Object.keys(base)) !== JSON.stringify(Object.keys(head))) return refuse("an app was added, removed, or moved");
  const changed = Object.keys(base).filter((name) => JSON.stringify(base[name]) !== JSON.stringify(head[name]));
  if (changed.length === 0) return refuse("no app changed");
  const isEntry = (value: unknown) => typeof value === "object" && value !== null && !Array.isArray(value);
  return {
    changed,
    problems: changed.flatMap((name) =>
      isEntry(head[name]) ? entryProblems(base[name]!, head[name]!).map((problem) => `${name}: ${problem}`) : [`${name}: not an entry`],
    ),
  };
}

/** `git diff --raw --no-renames -z` must name the lock alone, as the same kind of file. */
export function filesProblem(rawDiff: string): string | undefined {
  return /^:100644 100644 [0-9a-f]+ [0-9a-f]+ M\0nix\/packages\/apps\.json\0$/.test(rawDiff)
    ? undefined
    : `something other than the content of ${LOCK_PATH} changed`;
}

export function checkCommits(base: string, head: string, git: (...args: string[]) => string): Verdict {
  const refuse = (problem: string): Verdict => ({ changed: [], problems: [problem] });
  if (![base, head].every((commit) => /^[0-9a-f]{40}$/.test(commit))) return refuse("give two full commit hashes");
  // Exactly one commit on top of the base, so nothing hides in a merge or in between.
  if (git("rev-list", "--parents", "-n", "1", head).trim() !== `${head} ${base}`) return refuse("the change is not one commit on top of the base");
  const problem = filesProblem(git("diff", "--raw", "--no-renames", "--no-ext-diff", "-z", base, head));
  if (problem) return refuse(problem);
  return checkLock(git("show", `${base}:${LOCK_PATH}`), git("show", `${head}:${LOCK_PATH}`));
}

if (import.meta.main) {
  const git = (...args: string[]) => {
    const result = Bun.spawnSync(["git", ...args], { stderr: "inherit" });
    if (result.exitCode !== 0) throw new Error(`git ${args[0]} failed`);
    return result.stdout.toString();
  };
  try {
    const args = process.argv.slice(2);
    const { changed, problems } =
      args[0] === "--files"
        ? checkLock(readFileSync(args[1] ?? "", "utf8"), readFileSync(args[2] ?? "", "utf8"))
        : checkCommits(args[0] ?? "", args[1] ?? "", git);
    for (const problem of problems) console.error(`[refused] ${problem}`);
    if (problems.length > 0) process.exit(1);
    for (const name of changed) console.log(name);
  } catch (error) {
    console.error(`[refused] ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
