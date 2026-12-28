import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

type Job = { needs?: string | string[]; if?: string; outputs?: Record<string, string>; steps: { run?: string }[] };

const root = join(import.meta.dir, "..");
const { jobs } = Bun.YAML.parse(readFileSync(join(root, ".github/workflows/ci.yml"), "utf8")) as { jobs: Record<string, Job> };

function passes(needs: unknown): boolean {
  const input = typeof needs === "string" ? needs : JSON.stringify(needs);
  return Bun.spawnSync(["sh", join(import.meta.dir, "ci-result.sh")], { stdin: Buffer.from(input), stderr: "ignore" }).exitCode === 0;
}
const nix = (packages: string | undefined, result = "success") => ({ result, outputs: packages === undefined ? {} : { packages } });

test("passes when the needed build passed, or when none was needed", () => {
  expect(passes({ nix: nix("true"), packages: { result: "success" } })).toBe(true);
  expect(passes({ nix: nix("false"), packages: { result: "skipped" } })).toBe(true);
});

test("fails when the detection failed, although GitHub only skips the build", () => {
  expect(passes({ nix: nix(undefined, "failure"), packages: { result: "skipped" } })).toBe(false);
  expect(passes({ nix: nix("false", "failure"), packages: { result: "skipped" } })).toBe(false);
  expect(passes({ nix: nix(undefined, "cancelled"), packages: { result: "skipped" } })).toBe(false);
});

test("fails when the detection said nothing", () => {
  expect(passes({ nix: nix(undefined), packages: { result: "skipped" } })).toBe(false);
  expect(passes({ nix: nix(""), packages: { result: "skipped" } })).toBe(false);
});

test("fails when a needed build did not pass, or one of several did not", () => {
  for (const result of ["failure", "cancelled", "skipped"]) expect(passes({ nix: nix("true"), packages: { result } })).toBe(false);
  const outputs = { packages: "true", shortcuts: "true" };
  expect(passes({ nix: { result: "success", outputs }, packages: { result: "success" }, shortcuts: { result: "failure" } })).toBe(false);
});

test("fails on input that it cannot read", () => {
  for (const input of ["", "{}", "not JSON"]) expect(passes(input)).toBe(false);
});

test("ci.yml: the result job always runs and knows every job that can be skipped", () => {
  const optional = Object.entries(jobs).filter(([id, job]) => job.if && id !== "mac").map(([id]) => id);
  expect(optional).not.toEqual([]);
  expect(jobs.mac!.if).toBe("always()");
  expect([jobs.mac!.needs].flat().sort()).toEqual(["nix", ...optional].sort());
  for (const id of optional) {
    expect(jobs[id]!.needs).toBe("nix");
    expect(jobs[id]!.if).toBe(`needs.nix.outputs.${id} == 'true'`);
    expect(jobs.nix!.outputs?.[id]).toBe(`\${{ steps.changed.outputs.${id} }}`);
  }
});

test("ci-changed.sh answers for every job that can be skipped, on main as well", () => {
  const run = Bun.spawnSync(["sh", join(import.meta.dir, "ci-changed.sh"), "--main"]);
  expect(run.exitCode).toBe(0);
  const answers = Object.fromEntries(run.stdout.toString().trim().split("\n").map((line) => line.split("=")));
  for (const id of Object.keys(jobs).filter((id) => jobs[id]!.if && id !== "mac")) expect(answers[id]).toMatch(/^(true|false)$/);
});

test("Colima-only changes need the Colima check even when no package changed", () => {
  const cwd = mkdtempSync(join(tmpdir(), "dotfiles-ci-change-"));
  try {
    const bin = join(cwd, "bin");
    mkdirSync(bin);
    writeFileSync(join(bin, "nix"), "#!/bin/sh\necho '[]'\n", { mode: 0o700 });
    mkdirSync(join(cwd, "scripts"));
    copyFileSync(join(import.meta.dir, "ci-changed.sh"), join(cwd, "scripts/ci-changed.sh"));
    const env = {
      PATH: `${bin}:${process.env.PATH}`,
      HOME: cwd,
      XDG_CONFIG_HOME: cwd,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
    };
    function run(...cmd: string[]) {
      const result = Bun.spawnSync(cmd, { cwd, env });
      expect(result.stderr.toString()).toBe("");
      expect(result.exitCode).toBe(0);
      return result.stdout.toString().trim().split("\n");
    }
    run("git", "init", "-q", "--template=");
    run("git", "commit", "-q", "--allow-empty", "-m", "base");
    for (const [path, needed] of [
      ["nix/flake/checks.nix", true],
      ["nix/modules/home/darwin/colima.nix", true],
      ["scripts/colima-plugin-links.sh", true],
      ["README.md", false],
    ] as const) {
      const file = join(cwd, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, "changed\n");
      run("git", "add", "--", path);
      run("git", "commit", "-q", "-m", path);
      const output = run("sh", "scripts/ci-changed.sh", "HEAD^");
      expect(output).toContain(`colima=${needed}`);
      expect(output).toContain("packages=false");
    }
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
