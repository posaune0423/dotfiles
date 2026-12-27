import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchAll, tarballs } from "../nix/packages/npm-tarballs.mjs";

const work = mkdtempSync(join(tmpdir(), "npm-tarballs-test-"));
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => new Response(new URL(request.url).pathname) });
afterAll(() => {
  server.stop(true);
  rmSync(work, { recursive: true });
});

const sha512 = (content: string) => `sha512-${createHash("sha512").update(content).digest("base64")}`;
const url = "https://registry.npmjs.org/a/-/a-1.0.0.tgz";
const module = { resolved: url, integrity: sha512("a") };

test("leaves out other platforms and what comes inside another package", () => {
  const packages = {
    "": {},
    "node_modules/a": module,
    "node_modules/linux": { ...module, integrity: sha512("l"), os: ["linux"] },
    "node_modules/intel": { ...module, integrity: sha512("i"), cpu: ["x64"] },
    "node_modules/mac": { ...module, integrity: sha512("m"), os: ["darwin"], cpu: ["arm64"] },
    "node_modules/musl": { ...module, integrity: sha512("musl"), os: ["linux"], libc: ["musl"] },
    "node_modules/a/node_modules/bundled": { version: "1.0.0" },
  };
  expect([...tarballs({ packages }, "darwin", "arm64").values()].map((file) => file.integrity)).toEqual([sha512("a"), sha512("m")]);
  expect([...tarballs({ packages }, "linux", "arm64").values()].map((file) => file.integrity)).toEqual([sha512("a"), sha512("l")]);
});

test("refuses a package without SHA-512 or https", () => {
  const lock = (change: object) => ({ packages: { "node_modules/a": { ...module, ...change } } });
  expect(() => tarballs(lock({ integrity: undefined }), "darwin", "arm64")).toThrow("no SHA-512");
  expect(() => tarballs(lock({ integrity: "sha1-2jmj7l5rSw0yVb/vlWAYkK/YBwk=" }), "darwin", "arm64")).toThrow("no SHA-512");
  expect(() => tarballs(lock({ resolved: "http://example.com/a.tgz" }), "darwin", "arm64")).toThrow("https");
});

test("writes what matches the lock", async () => {
  const folder = join(work, "good");
  await fetchAll(new Map([["a.tgz", { url: `${server.url}a`, integrity: sha512("/a") }]]), folder, 1);
  expect(readFileSync(join(folder, "a.tgz"), "utf8")).toBe("/a");
});

test("fails and writes nothing when the content differs from the lock", async () => {
  const folder = join(work, "bad");
  await expect(fetchAll(new Map([["a.tgz", { url: `${server.url}a`, integrity: sha512("other") }]]), folder, 1)).rejects.toThrow("the lock says");
  expect(existsSync(folder) ? readdirSync(folder) : []).toEqual([]);
});
