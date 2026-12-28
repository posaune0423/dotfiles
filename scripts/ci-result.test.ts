import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { assessJobs, issuePlan, shouldRerun } from "./workflow-result";
import ciShortage from "./fixtures/workflow-result/ci-shortage-jobs.json";
import systemJobs from "./fixtures/workflow-result/system-jobs.json";
import shortageAnnotations from "./fixtures/workflow-result/shortage-annotations.json";
import macCheckLog from "./fixtures/workflow-result/mac-check-logs.json";
import openIssues from "./fixtures/workflow-result/open-issues.json";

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

const sources = {
  annotations: async () => shortageAnnotations,
  stepLog: async () => macCheckLog,
};
const recordedRun = { id: 52256091347, path: ".github/workflows/ci.yml", run_attempt: 1, status: "completed", conclusion: "failure" };

test("a Mac runner shortage fails Mac checks and permits one rerun of the workflow", async () => {
  const result = await assessJobs("ci", ciShortage, sources);
  expect(result.kind).toBe("shortage");
  expect(shouldRerun(recordedRun, recordedRun.id, result)).toBe(true);
  for (const update of [{ run_attempt: 2 }, { status: "queued" }, { status: "in_progress" }, { conclusion: "success" }]) {
    expect(shouldRerun({ ...recordedRun, ...update }, recordedRun.id, result)).toBe(false);
  }
  for (const result of ["cancelled", "abandoned"]) {
    expect(passes({ nix: nix("true"), packages: { result } })).toBe(false);
  }
});

test("System shortage is neither success nor a failure to report in an Issue", async () => {
  const response = structuredClone(systemJobs);
  response.jobs.find((job) => job.name === "Report the result")!.status = "in_progress";
  const result = await assessJobs("system", response, sources, true);
  expect(result.kind).toBe("shortage");
  expect(issuePlan(result.kind, [openIssues])).toEqual(null);
});

test("a failed build is reported, including alongside a Mac runner shortage", async () => {
  for (const build of ["cancelled", "success"]) {
    const response = structuredClone(systemJobs);
    response.jobs[0]!.conclusion = build;
    response.jobs[1]!.conclusion = "failure";
    const result = await assessJobs("system", response, {
      ...sources, annotations: async () => { throw new Error("Checks API unavailable"); },
    });
    expect(result.kind).toBe("failure");
    expect(shouldRerun({ ...recordedRun, path: ".github/workflows/system.yml" }, recordedRun.id, result)).toBe(false);
    expect(issuePlan(result.kind, [openIssues])).toEqual({ update: 95, close: [94, 93] });
  }
});

test("a Mac checks failure with another failing dependency is not attributed to the shortage", async () => {
  const stepLog = async () => macCheckLog + "\n2026-12-28T09:56:39.000Z [fail] packages: skipped, needed: true";
  expect((await assessJobs("ci", ciShortage, { ...sources, stepLog })).kind).toBe("failure");
});

test("a manual cancellation never triggers a rerun or updates the failure Issue", async () => {
  const mixed = structuredClone(systemJobs);
  mixed.jobs[1]!.conclusion = "cancelled";
  for (const result of [
    await assessJobs("system", systemJobs, { ...sources, annotations: async () => [] }),
    await assessJobs("system", mixed, sources),
  ]) {
    expect(result.kind).toBe("cancelled");
    expect(shouldRerun({ ...recordedRun, conclusion: "cancelled" }, recordedRun.id, result)).toBe(false);
    expect(issuePlan(result.kind, [openIssues])).toEqual(null);
  }
});

test("a cancelled Mac job that had steps or a runner is not a shortage", async () => {
  for (const update of [{ steps: [{ number: 1, conclusion: "cancelled" }] }, { runner_name: "GitHub Actions" }]) {
    const response = structuredClone(systemJobs);
    Object.assign(response.jobs[0]!, update);
    expect((await assessJobs("system", response, sources)).kind).toBe("cancelled");
  }
});

test("success closes all bot duplicates and only those; a first failure creates an Issue", async () => {
  const response = structuredClone(systemJobs);
  response.jobs[0]!.conclusion = "success";
  const result = await assessJobs("system", response, sources);
  expect(result.kind).toBe("success");
  expect(issuePlan(result.kind, [openIssues.slice(0, 2), openIssues.slice(2)])).toEqual({ update: null, close: [95, 94, 93] });
  expect(issuePlan("failure", [[openIssues[3]]])).toEqual({ update: null, close: [] });
  expect(issuePlan("failure", [[]])).toEqual({ update: null, close: [] });
});

test("incomplete or malformed API data fails closed", async () => {
  for (const response of [null, {}, { total_count: 0, jobs: [] }, { ...systemJobs, total_count: 99 }, { total_count: 1, jobs: [{}] }]) {
    await expect(assessJobs("system", response, sources)).rejects.toThrow();
  }
  await expect(assessJobs("system", systemJobs, { ...sources, annotations: async () => [{}] })).rejects.toThrow();
  expect(shouldRerun({}, recordedRun.id, { kind: "shortage", failures: [] })).toBe(false);
  for (const response of [[], {}, [[{ ...openIssues[0], user: undefined }]]]) {
    expect(() => issuePlan("success", response)).toThrow();
  }
});
