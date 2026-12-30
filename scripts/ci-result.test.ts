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
    for (const name of ["ci-changed.sh", "ci-changed.ts"]) {
      copyFileSync(join(import.meta.dir, name), join(cwd, "scripts", name));
    }
    const env = {
      PATH: `${bin}:${dirname(process.execPath)}:${process.env.PATH}`,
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

test("System only ignores a skipped report when classifying a runner shortage", async () => {
  const response = structuredClone(systemJobs);
  const report = response.jobs.find((job) => job.name === "Report the result")!;
  report.conclusion = "skipped";
  const result = await assessJobs("system", response, sources);
  expect(result.kind).toBe("shortage");
  expect(shouldRerun({ ...recordedRun, path: ".github/workflows/system.yml" }, recordedRun.id, result)).toBe(true);
  response.jobs[1]!.conclusion = "skipped";
  expect((await assessJobs("system", response, sources)).kind).toBe("failure");
  response.jobs[1]!.conclusion = "success";
  report.conclusion = "failure";
  expect((await assessJobs("system", response, sources)).kind).toBe("failure");
});

test("the newest bot issue remains open when API pages arrive oldest first", () => {
  expect(issuePlan("failure", [[openIssues[2]], [openIssues[1], openIssues[0], openIssues[3]]]))
    .toEqual({ update: 95, close: [94, 93] });
});

const repository = "example/dotfiles";
const commit = "a".repeat(40);
const newerCommit = "b".repeat(40);
const runEndpoint = `repos/${repository}/actions/runs/${recordedRun.id}`;
const mainTip = `GET repos/${repository}/git/ref/heads/main`;
const systemJobsRequest = `GET ${runEndpoint}/jobs?filter=latest&per_page=100`;
const rerunRequest = `POST ${runEndpoint}/rerun`;
const issueWrites = [95, 94, 93].map((number) => `PATCH repos/${repository}/issues/${number}`);
const successfulNeeds = { build: { result: "success" } };
const failedNeeds = { build: { result: "success" }, nixos: { result: "failure" } };

function gitRef(branch: string, sha: string) {
  return { ref: `refs/heads/${branch}`, object: { type: "commit", sha } };
}

function runReporter(
  mode: "rerun" | "report",
  responses: Record<string, unknown>,
  needs = successfulNeeds,
  run = { ...recordedRun, event: "push", head_branch: "main", head_sha: commit, head_repository: { full_name: repository } },
) {
  const cwd = mkdtempSync(join(tmpdir(), "dotfiles-workflow-result-"));
  try {
    writeFileSync(join(cwd, "gh"), `#!/usr/bin/env bun
import { appendFileSync } from "node:fs";
const [command, endpoint, ...args] = process.argv.slice(2);
const method = args.includes("--method") ? args[args.indexOf("--method") + 1] : "GET";
const key = \`\${method} \${endpoint}\`;
appendFileSync("requests", JSON.stringify({ key, args }) + "\\n");
if (command !== "api") process.exit(2);
if (args.includes("--method")) process.exit(0);
const responses = await Bun.file("responses.json").json();
if (!(key in responses)) process.exit(1);
console.log(typeof responses[key] === "string" ? responses[key] : JSON.stringify(responses[key]));
`, { mode: 0o700 });
    writeFileSync(join(cwd, "responses.json"), JSON.stringify({
      [`GET ${runEndpoint}/attempts/1/jobs?per_page=100`]: run.event === "pull_request" ? ciShortage : systemJobs,
      [`GET ${runEndpoint}`]: run,
      [`GET repos/${repository}/check-runs/${systemJobs.jobs[0]!.id}/annotations?per_page=100`]: [shortageAnnotations],
      [`GET repos/${repository}/check-runs/161638963745/annotations?per_page=100`]: [shortageAnnotations],
      [`GET repos/${repository}/actions/jobs/161646971843/steps/3/logs`]: macCheckLog,
      [`GET repos/${repository}/issues?state=open&per_page=100`]: [openIssues],
      ...responses,
    }));
    writeFileSync(join(cwd, "event.json"), JSON.stringify({ workflow_run: run }));
    const processResult = Bun.spawnSync([process.execPath, "--no-env-file", "--no-install", join(import.meta.dir, "workflow-result.ts"), mode], {
      cwd,
      env: {
        PATH: `${cwd}:${dirname(process.execPath)}:${process.env.PATH}`,
        GITHUB_REPOSITORY: repository,
        GITHUB_REF_NAME: "main",
        GITHUB_EVENT_PATH: join(cwd, "event.json"),
        GITHUB_RUN_ID: String(run.id),
        GITHUB_SHA: commit,
        GITHUB_SERVER_URL: "https://example.invalid",
        SYSTEM_NEEDS: JSON.stringify(needs),
      },
    });
    const requests = readFileSync(join(cwd, "requests"), "utf8").trim().split("\n")
      .map((line) => JSON.parse(line) as { key: string; args: string[] });
    return {
      exitCode: processResult.exitCode,
      stderr: processResult.stderr.toString(),
      requests: requests.map(({ key }) => key),
      writes: requests.filter(({ key }) => !key.startsWith("GET ")),
    };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function writeEndpoints(result: ReturnType<typeof runReporter>): string[] {
  return result.writes.map(({ key }) => key);
}

const systemRun = {
  ...recordedRun, path: ".github/workflows/system.yml", event: "push", head_branch: "main", head_sha: commit,
  head_repository: { full_name: repository },
};

test("rerun rechecks the default branch tip immediately before posting", () => {
  const result = runReporter("rerun", { [mainTip]: gitRef("main", commit) }, successfulNeeds, systemRun);
  expect(result.exitCode).toBe(0);
  expect(result.requests.slice(-3)).toEqual([`GET ${runEndpoint}`, mainTip, rerunRequest]);
  expect(writeEndpoints(result)).toEqual([rerunRequest]);
});

test.each([
  ["stale", { [mainTip]: gitRef("main", newerCommit) }],
  ["unverifiable", {}],
])("rerun leaves a %s default branch run alone", (_condition, responses) => {
  const result = runReporter("rerun", responses, successfulNeeds, systemRun);
  expect(result.exitCode).toBe(0);
  expect(result.writes).toEqual([]);
  expect(result.requests.at(-1)).toBe(mainTip);
});

const manualSystemRun = { ...systemRun, event: "workflow_dispatch", head_branch: "maintenance/runner" };
const manualSystemTip = `GET repos/${repository}/git/ref/heads/maintenance%2Frunner`;

test("manually dispatched System reruns the current tip of a non-default branch", () => {
  const result = runReporter("rerun", {
    [mainTip]: gitRef("main", newerCommit),
    [manualSystemTip]: gitRef(manualSystemRun.head_branch, commit),
  }, successfulNeeds, manualSystemRun);
  expect(result.exitCode).toBe(0);
  expect(writeEndpoints(result)).toEqual([rerunRequest]);
  expect(result.requests.slice(-2)).toEqual([manualSystemTip, rerunRequest]);
});

test("manually dispatched System leaves a stale non-default branch run alone", () => {
  const result = runReporter("rerun", {
    [mainTip]: gitRef("main", commit),
    [manualSystemTip]: gitRef(manualSystemRun.head_branch, newerCommit),
  }, successfulNeeds, manualSystemRun);
  expect(result.exitCode).toBe(0);
  expect(result.writes).toEqual([]);
  expect(result.requests.at(-1)).toBe(manualSystemTip);
});

test("a run with a missing or malformed head repository never reruns", () => {
  for (const head_repository of [null, { full_name: "../dotfiles" }, { full_name: "example/.." }]) {
    const result = runReporter("rerun", {
      [`GET ${runEndpoint}`]: { ...systemRun, head_repository },
      [mainTip]: gitRef("main", commit),
    }, successfulNeeds, systemRun);
    expect(result.exitCode).toBe(0);
    expect(result.writes).toEqual([]);
    expect(result.requests.at(-1)).toBe(`GET ${runEndpoint}`);
  }
});

const prRun = { ...systemRun, path: ".github/workflows/ci.yml", event: "pull_request", head_branch: "feature/topic" };
const prTip = `GET repos/${repository}/git/ref/heads/feature%2Ftopic`;
const currentPr = { [prTip]: gitRef("feature/topic", commit), [mainTip]: gitRef("main", newerCommit) };

test("PR CI verifies its own head repository and branch tip before rerunning", () => {
  const current = runReporter("rerun", currentPr, successfulNeeds, prRun);
  expect(current.requests.slice(-2)).toEqual([prTip, rerunRequest]);
  expect(writeEndpoints(current)).toEqual([rerunRequest]);
});

test("PR CI leaves a stale head run alone", () => {
  const result = runReporter("rerun", { ...currentPr, [prTip]: gitRef("feature/topic", newerCommit) }, successfulNeeds, prRun);
  expect(result.writes).toEqual([]);
  expect(result.requests.at(-1)).toBe(prTip);
});

test("fork PR CI leaves an unverifiable head run alone even if the base has the same branch name", () => {
  const fork = runReporter("rerun", currentPr, successfulNeeds, {
    ...prRun, head_repository: { full_name: "someone/dotfiles" },
  });
  expect(fork.writes).toEqual([]);
  expect(fork.requests.at(-1)).toBe("GET repos/someone/dotfiles/git/ref/heads/feature%2Ftopic");
});

const greenSystemJobs = structuredClone(systemJobs);
greenSystemJobs.jobs[0]!.conclusion = "success";

test("successful System closes bot issues when its commit is the verified default branch tip", () => {
  const current = runReporter("report", { [systemJobsRequest]: greenSystemJobs, [mainTip]: gitRef("main", commit) });
  expect(current.exitCode).toBe(0);
  expect(writeEndpoints(current)).toEqual(issueWrites);
  expect(current.requests.slice(-4)).toEqual([mainTip, ...issueWrites]);
});

test.each([
  ["stale", { [mainTip]: gitRef("main", newerCommit) }],
  ["unverifiable", {}],
])("successful System leaves bot issues open when its commit is %s", (_condition, responses) => {
  const result = runReporter("report", { [systemJobsRequest]: greenSystemJobs, ...responses });
  expect(result.exitCode).toBe(0);
  expect(result.writes).toEqual([]);
  expect(result.requests.at(-1)).toBe(mainTip);
});

test("a failing System run still sends its report after the default branch advances", () => {
  const response = structuredClone(systemJobs);
  response.jobs[1]!.conclusion = "failure";
  const result = runReporter("report", { [systemJobsRequest]: response, [mainTip]: gitRef("main", newerCommit) }, failedNeeds);
  expect(result.exitCode).toBe(0);
  expect(writeEndpoints(result)).toEqual(issueWrites);
  expect(result.writes[0]!.args.join(" ")).toContain(`${response.jobs[1]!.name} (failure)`);
});

test("System reports a known dependency failure when Jobs API fails or is malformed", () => {
  for (const responses of [{}, { [systemJobsRequest]: { total_count: 1, jobs: [{}] } }]) {
    const result = runReporter("report", responses, failedNeeds);
    expect(result.exitCode).toBe(0);
    expect(writeEndpoints(result)).toEqual(issueWrites);
    expect(result.writes[0]!.args.join(" ")).toContain("nixos (failure)");
  }
});

test("System stops without writing if Jobs API fails and needs shows no failure", () => {
  for (const responses of [{}, { [systemJobsRequest]: { total_count: 0, jobs: [] } }]) {
    const result = runReporter("report", responses);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toMatch(/GitHub API request failed|Malformed or empty workflow jobs response/);
    expect(result.writes).toEqual([]);
  }
});
