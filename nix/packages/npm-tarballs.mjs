// Download every tarball of one package-lock.json for one platform, in one step.
//   node npm-tarballs.mjs <package-lock.json> <new folder> <os> <cpu>
// Each file is checked against the SHA-512 in the lock before it is written.
// nix/packages/npm-cli.nix runs this in a fixed-output derivation, and
// scripts/nix-bump.ts runs it to record the hash of the folder.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { argv } from "node:process";

const PARALLEL = 32;
const TRIES = 4;

const accepts = (allowed, value) => !allowed || allowed.includes(value) || allowed.includes("any");

/** File name -> { url, integrity }. npm-cli.nix makes the same names and the same choice. */
export function tarballs(lock, os, cpu) {
  const files = new Map();
  for (const [path, module] of Object.entries(lock.packages)) {
    if (!module.resolved || !accepts(module.os, os) || !accepts(module.cpu, cpu) || !accepts(module.libc, "glibc")) continue;
    const { resolved: url, integrity } = module;
    if (!url.startsWith("https://")) throw new Error(`${path} is not downloaded over https`);
    if (!/^sha512-[A-Za-z0-9+/]{86}==$/.test(integrity ?? "")) throw new Error(`${path} has no SHA-512 in the lock`);
    files.set(`${integrity.slice(7, -2).replaceAll("+", "-").replaceAll("/", "_")}.tgz`, { url, integrity });
  }
  return files;
}

async function download({ url, integrity }, tries) {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const body = Buffer.from(await response.arrayBuffer());
      const actual = `sha512-${createHash("sha512").update(body).digest("base64")}`;
      if (actual !== integrity) throw new Error(`the content is ${actual}, the lock says ${integrity}`);
      return body;
    } catch (error) {
      if (attempt === tries) throw new Error(`${url}: ${error.message}`, { cause: error });
      await new Promise((resolve) => setTimeout(resolve, 1000 * 2 ** attempt));
    }
  }
}

export async function fetchAll(files, folder, tries = TRIES) {
  mkdirSync(folder);
  const queue = [...files];
  await Promise.all(
    Array.from({ length: PARALLEL }, async () => {
      for (let next = queue.pop(); next; next = queue.pop()) writeFileSync(join(folder, next[0]), await download(next[1], tries));
    }),
  );
}

if (import.meta.main) {
  const [lockPath, folder, os, cpu] = argv.slice(2);
  await fetchAll(tarballs(JSON.parse(readFileSync(lockPath, "utf8")), os, cpu), folder);
}
