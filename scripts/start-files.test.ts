import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { outdated, withHash } from "./start-files";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8");
const old = "0".repeat(64);
const hash = "a".repeat(64);

test("the hashes in the repository are right", () => {
  expect([...outdated(read).keys()]).toEqual([]);
});

test("a hash is replaced on the same line and on the next one, in every place", () => {
  expect(withHash(`x start/unix.sh'; ${old}'\nstart/unix.sh -o f\necho "${old}  f"`, "start/unix.sh", hash)).toBe(
    `x start/unix.sh'; ${hash}'\nstart/unix.sh -o f\necho "${hash}  f"`,
  );
});

test("the hash of another file stays", () => {
  const text = `start/unix.sh ${old}\nstart/windows.ps1 ${old}`;
  expect(withHash(text, "start/unix.sh", hash)).toBe(`start/unix.sh ${hash}\nstart/windows.ps1 ${old}`);
  expect(() => withHash(`start/unix.sh.old ${old}`, "start/unix.sh", hash)).toThrow();
});

test("the start command and CI install the same Nix", () => {
  const start = read("start/unix.sh");
  const action = read(".github/actions/install-nix/action.yml");
  const pick = (text: string, pattern: RegExp) => pattern.exec(text)?.[1];
  const version = pick(start, /^NIX_VERSION=(.+)$/m);
  const installer = pick(start, /^NIX_SHA256=(.+)$/m);
  expect(version).toBeString();
  expect(installer).toBeString();
  expect(version).toBe(pick(action, /^\s*NIX_VERSION: (.+)$/m));
  expect(installer).toBe(pick(action, /^\s*INSTALLER_SHA256: (.+)$/m));
});
