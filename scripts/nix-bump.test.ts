import { expect, test } from "bun:test";
import { pick, stableNpmVersions } from "./nix-bump";

const now = new Date("2026-12-25T00:00:00Z");
const published = [
  { version: "1.0.0", publishedAt: "2026-12-01T00:00:00Z" },
  { version: "1.1.0", publishedAt: "2026-12-20T00:00:00Z" },
  { version: "1.2.0", publishedAt: "2026-12-24T12:00:00Z" },
];

test("waits until a version is old enough", () => {
  expect(pick(published, { now: false }, now).version).toBe("1.1.0");
});

test("--now takes a version published today", () => {
  expect(pick(published, { now: true }, now).version).toBe("1.2.0");
});

test("--version takes exactly that version and rejects an unknown one", () => {
  expect(pick(published, { now: false, version: "1.2.0" }, now).version).toBe("1.2.0");
  expect(() => pick(published, { now: false, version: "9.9.9" }, now)).toThrow("was not published");
});

test("fails instead of taking a version that is too new", () => {
  expect(() => pick(published.slice(2), { now: false }, now)).toThrow("--now");
});

test("ignores prereleases, deprecated versions, and versions above latest", () => {
  const time = {
    created: "2026-01-01T00:00:00Z",
    "1.0.0": "2026-12-01T00:00:00Z",
    "1.1.0": "2026-12-02T00:00:00Z",
    "1.2.0-beta.1": "2026-12-03T00:00:00Z",
    "2.0.0": "2026-12-04T00:00:00Z",
  };
  const versions = stableNpmVersions(time, "1.1.0", new Set(["1.0.0"])).map((entry) => entry.version);
  expect(versions).toEqual(["1.1.0"]);
});
