// Keep the hashes that a new machine checks before it runs a file of this repository.
//   bun scripts/start-files.ts           fails when one is out of date
//   bun scripts/start-files.ts --write   writes the right ones
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** `holder` names `file` and its hash on the same line, or on the line after it. */
type Link = { holder: string; file: string };

// In this order: a hash in windows.ps1 changes windows.ps1 itself.
export const LINKS: Link[] = [
  { holder: "start/windows.ps1", file: "start/unix.sh" },
  { holder: "start/windows.ps1", file: "start/windows.winget" },
  { holder: "README.md", file: "start/unix.sh" },
  { holder: "README.md", file: "start/windows.ps1" },
];

export const sha256 = (content: string | Buffer) => createHash("sha256").update(content).digest("hex");

/** Puts `hash` into every place of `text` that names `file`. */
export function withHash(text: string, file: string, hash: string): string {
  const place = new RegExp(`(${file.replaceAll(".", "\\.")}(?![\\w.])[^\\n]*?(?:\\n[^\\n]*?)??)\\b[0-9a-fA-F]{64}\\b`, "g");
  if (!place.test(text)) throw new Error(`no hash next to ${file}`);
  return text.replace(place, `$1${hash}`);
}

/** The files with a wrong hash, with their right content. */
export function outdated(read: (path: string) => string): Map<string, string> {
  const changed = new Map<string, string>();
  const now = (path: string) => changed.get(path) ?? read(path);
  for (const { holder, file } of LINKS) {
    const text = withHash(now(holder), file, sha256(now(file)));
    if (text !== now(holder)) changed.set(holder, text);
  }
  return changed;
}

if (import.meta.main) {
  const root = join(import.meta.dir, "..");
  const wrong = outdated((path) => readFileSync(join(root, path), "utf8"));
  for (const [path, text] of wrong) {
    if (process.argv.includes("--write")) writeFileSync(join(root, path), text);
    else console.error(`[fail] ${path} has an old hash; run bun scripts/start-files.ts --write`);
  }
  if (wrong.size > 0 && !process.argv.includes("--write")) process.exit(1);
}
