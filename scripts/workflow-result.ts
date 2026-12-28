type Workflow = "ci" | "system";
type Step = { name?: string; number: number; conclusion: string };
type Job = {
  id: number;
  name: string;
  status: string;
  conclusion: string;
  labels: string[];
  runner_name: string | null;
  steps: Step[];
};
type Result = {
  kind: "success" | "failure" | "cancelled" | "shortage";
  failures: Pick<Job, "name" | "conclusion">[];
};
type Evidence = {
  annotations(id: number): Promise<unknown>;
  stepLog(id: number, step: number): Promise<string>;
};

const shortageMessage = "The job was not acquired by Runner of type hosted even after multiple attempts";
const issueTitle = "mainのシステム全体のビルドが失敗しています";
const reportJob = "Report the result";
const macGate = "Mac checks";
const macJobs = new Map([
  ["Changed packages", "packages"],
  ["Colima CLI and Docker plugins", "colima"],
  ["Nix app recipes and updates", "app_updates"],
  ["Nix app seeds", "seeds"],
  ["macOS app shortcuts", "shortcuts"],
  ["macOS resource controls", "resource_controls"],
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isId(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function isJob(value: unknown): value is Job {
  return isRecord(value) && isId(value.id) && typeof value.name === "string" &&
    value.status === "completed" && typeof value.conclusion === "string" && value.conclusion.length > 0 &&
    (value.runner_name === null || typeof value.runner_name === "string") &&
    Array.isArray(value.labels) && value.labels.every((label) => typeof label === "string") &&
    Array.isArray(value.steps) && value.steps.every((step) => isRecord(step) && isId(step.number) &&
      typeof step.conclusion === "string" && (step.name === undefined || typeof step.name === "string"));
}

async function hasCapacityAnnotation(job: Job, evidence: Evidence): Promise<boolean> {
  if (job.steps.length !== 0 || job.runner_name ||
      !job.labels.some((label) => label.startsWith("macos-"))) return false;
  const annotations = await evidence.annotations(job.id);
  if (!Array.isArray(annotations) || !annotations.every((annotation) =>
    isRecord(annotation) && typeof annotation.path === "string" &&
    typeof annotation.annotation_level === "string" && typeof annotation.message === "string")) {
    throw new Error("Malformed check run annotations");
  }
  return annotations.some((annotation) => annotation.path === ".github" &&
    annotation.annotation_level === "failure" && annotation.message === shortageMessage);
}

async function macGateFailedOnlyOnShortages(gate: Job, shortages: Job[], evidence: Evidence): Promise<boolean> {
  const failed = gate.steps.filter((step) => step.conclusion !== "success");
  const step = failed[0];
  if (failed.length !== 1 || step?.name !== "Every needed job passed" || step.conclusion !== "failure") return false;
  const log = await evidence.stepLog(gate.id, step.number);
  const failedLines = log.split(/\r?\n/).filter((line) => line.includes("[fail]"));
  const ids = new Set(shortages.map((job) => macJobs.get(job.name)));
  // The needs context can call an unacquired job "abandoned" even when the REST
  // jobs endpoint calls it "cancelled". Both still fail scripts/ci-result.sh.
  return failedLines.length === ids.size && failedLines.every((line) => {
    const match = /^\S+Z \[fail\] (\w+): (cancelled|abandoned), needed: true$/.exec(line);
    return match !== null && ids.delete(match[1]);
  });
}

export async function assessJobs(workflow: Workflow, response: unknown, evidence: Evidence, reporting = false): Promise<Result> {
  if (!isRecord(response) || !Array.isArray(response.jobs) || response.total_count !== response.jobs.length) {
    throw new Error("Incomplete workflow jobs response");
  }
  // While reporting from inside System, the report job itself is still running.
  const jobs = response.jobs.filter((job: unknown) => !(reporting && isRecord(job) && job.name === reportJob));
  if (jobs.length === 0 || !jobs.every(isJob) || new Set(jobs.map((job) => job.id)).size !== jobs.length) {
    throw new Error("Malformed or empty workflow jobs response");
  }

  const unsuccessful = jobs.filter((job) => job.conclusion !== "success" &&
    !(job.conclusion === "skipped" && (workflow === "ci" || job.name === reportJob)));
  const isGateFailure = (job: Job) => workflow === "ci" && job.name === macGate && job.conclusion === "failure";
  const failures = unsuccessful.filter((job) => job.conclusion !== "cancelled" && !isGateFailure(job));
  if (failures.length > 0) return { kind: "failure", failures };

  const gates = unsuccessful.filter(isGateFailure);
  const shortages: Job[] = [];
  let cancelled = false;
  for (const job of unsuccessful.filter((job) => job.conclusion === "cancelled")) {
    if (await hasCapacityAnnotation(job, evidence)) shortages.push(job);
    else cancelled = true;
  }

  if (gates.length === 1 && shortages.length > 0 && !cancelled &&
      await macGateFailedOnlyOnShortages(gates[0]!, shortages, evidence)) {
    return { kind: "shortage", failures };
  }
  if (gates.length > 0) return { kind: "failure", failures: gates };
  if (cancelled) return { kind: "cancelled", failures };
  return { kind: shortages.length > 0 ? "shortage" : "success", failures };
}

export function shouldRerun(run: unknown, runId: number, result: Result): boolean {
  return result.kind === "shortage" && isRecord(run) && run.id === runId &&
    (run.path === ".github/workflows/ci.yml" || run.path === ".github/workflows/system.yml") &&
    run.status === "completed" && run.run_attempt === 1 &&
    (run.conclusion === "failure" || run.conclusion === "cancelled");
}

export function issuePlan(kind: Result["kind"], pages: unknown): { update: number | null; close: number[] } | null {
  if (kind !== "success" && kind !== "failure") return null;
  if (!Array.isArray(pages) || pages.length === 0 || !pages.every(Array.isArray)) {
    throw new Error("Malformed open issues response");
  }
  const numbers = new Set<number>();
  for (const issue of pages.flat()) {
    if (!isRecord(issue) || typeof issue.title !== "string") throw new Error("Malformed issue");
    if (issue.title !== issueTitle || "pull_request" in issue) continue;
    if (!isId(issue.number) || typeof issue.state !== "string" || !isRecord(issue.user) ||
        typeof issue.user.login !== "string" || typeof issue.user.type !== "string") {
      throw new Error("Malformed matching issue");
    }
    if (issue.state === "open" && issue.user.login === "github-actions[bot]" && issue.user.type === "Bot") {
      numbers.add(issue.number);
    }
  }
  const close = [...numbers].sort((a, b) => b - a);
  const update = kind === "failure" ? close.shift() ?? null : null;
  return { update, close };
}

async function api(endpoint: string, ...args: string[]): Promise<string> {
  const command = Bun.spawn(["gh", "api", endpoint, ...args], { stdout: "pipe", stderr: "ignore" });
  const output = await command.stdout.text();
  if (await command.exited !== 0) throw new Error(`GitHub API request failed for ${endpoint}`);
  return output;
}

async function readPages(endpoint: string): Promise<unknown[][]> {
  const pages: unknown = JSON.parse(await api(endpoint, "--paginate", "--slurp"));
  if (!Array.isArray(pages) || pages.length === 0 || !pages.every(Array.isArray)) {
    throw new Error(`Malformed paginated response for ${endpoint}`);
  }
  return pages;
}

async function isCurrentTip(repo: string, branch: unknown, sha: unknown): Promise<boolean> {
  if (typeof branch !== "string" || branch.length === 0 || typeof sha !== "string" || !/^[0-9a-f]{40}$/.test(sha)) {
    return false;
  }
  try {
    const tip: unknown = JSON.parse(await api(`${repo}/git/ref/heads/${encodeURIComponent(branch)}`));
    return isRecord(tip) && tip.ref === `refs/heads/${branch}` &&
      isRecord(tip.object) && tip.object.type === "commit" && tip.object.sha === sha;
  } catch {
    console.warn("Unable to verify the current branch tip.");
    return false;
  }
}

async function rerunIsAtTip(repo: string, run: Record<string, unknown>): Promise<boolean> {
  // workflow_run sets GITHUB_REF_NAME to the default branch.
  const defaultBranch = process.env.GITHUB_REF_NAME;
  if (run.path === ".github/workflows/system.yml" || run.event === "push") {
    return isCurrentTip(repo, defaultBranch, run.head_sha);
  }
  if (run.event === "workflow_dispatch") return isCurrentTip(repo, run.head_branch, run.head_sha);
  if (run.event !== "pull_request" || !isRecord(run.head_repository)) return false;
  const headRepo = run.head_repository.full_name;
  if (typeof headRepo !== "string" || !/^[\w.-]+\/[\w.-]+$/.test(headRepo)) return false;
  return isCurrentTip(`repos/${headRepo}`, run.head_branch, run.head_sha);
}

async function main(): Promise<void> {
  const repo = `repos/${process.env.GITHUB_REPOSITORY}`;
  const evidence: Evidence = {
    annotations: async (id) => (await readPages(`${repo}/check-runs/${id}/annotations?per_page=100`)).flat(),
    stepLog: (id, step) => api(`${repo}/actions/jobs/${id}/steps/${step}/logs`, "--allow-escape-sequences"),
  };

  if (process.argv[2] === "rerun") {
    const event: unknown = await Bun.file(process.env.GITHUB_EVENT_PATH ?? "").json();
    if (!isRecord(event) || !isRecord(event.workflow_run)) throw new Error("Missing workflow_run payload");
    const run = event.workflow_run;
    const runId = run.id;
    if (!isId(runId)) throw new Error("Missing workflow_run id");
    const runPath = `${repo}/actions/runs/${runId}`;
    const jobs = JSON.parse(await api(`${runPath}/attempts/1/jobs?per_page=100`));
    // GitHub can cancel a workflow while it is still queued, before creating jobs.
    if (run.conclusion === "cancelled" && jobs?.total_count === 0 && Array.isArray(jobs.jobs) && jobs.jobs.length === 0) {
      console.log("Source workflow was cancelled before any jobs were created.");
      return;
    }
    const result = await assessJobs(run.path === ".github/workflows/system.yml" ? "system" : "ci", jobs, evidence);
    console.log(`Source workflow result: ${result.kind}`);
    if (result.kind !== "shortage") return;
    // The workflow serializes handlers for this run id. A queued duplicate will
    // see the newer attempt (or that the rerun is already queued) in this read.
    const latest: unknown = JSON.parse(await api(runPath));
    if (!isRecord(latest) || !shouldRerun(latest, runId, result)) return;
    if (await rerunIsAtTip(repo, latest)) await api(`${runPath}/rerun`, "--method", "POST");
    else console.log("Skipping rerun because the source commit is not the verified branch tip.");
    return;
  }

  if (process.argv[2] !== "report") throw new Error("Expected report or rerun");
  const runPath = `${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
  const needs: unknown = JSON.parse(process.env.SYSTEM_NEEDS ?? "{}");
  const dependencies = isRecord(needs) ? Object.entries(needs) : [];
  let result: Result;
  try {
    result = await assessJobs("system", JSON.parse(await api(`${runPath}/jobs?filter=latest&per_page=100`)), evidence, true);
  } catch (error) {
    const failures = dependencies.flatMap(([name, job]) =>
      isRecord(job) && job.result === "failure" ? [{ name, conclusion: "failure" }] : []);
    if (failures.length === 0) throw error;
    console.warn("Unable to assess System jobs; reporting failures confirmed by workflow dependencies.");
    result = { kind: "failure", failures };
  }
  console.log(`System result: ${result.kind}`);
  if (result.kind !== "success" && result.kind !== "failure") return;
  if (result.kind === "success" &&
      (dependencies.length === 0 || !dependencies.every(([, job]) => isRecord(job) && job.result === "success"))) {
    throw new Error("System job dependencies did not all succeed");
  }
  const plan = issuePlan(result.kind, await readPages(`${repo}/issues?state=open&per_page=100`));
  if (!plan) return;
  if (result.kind === "failure") {
    const runUrl = `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
    const jobs = result.failures.map((job) => `- ${job.name} (${job.conclusion})`).join("\n");
    const body = `\`just apply\`の前に直してください。\n\n${jobs}\n\n${process.env.GITHUB_SHA}\n${runUrl}`;
    if (plan.update === null) await api(`${repo}/issues`, "--method", "POST", "-f", `title=${issueTitle}`, "-f", `body=${body}`);
    else await api(`${repo}/issues/${plan.update}`, "--method", "PATCH", "-f", `body=${body}`);
  } else if (plan.close.length > 0 && !await isCurrentTip(repo, process.env.GITHUB_REF_NAME, process.env.GITHUB_SHA)) {
    console.log("Leaving failure issues open because the source commit is not the verified default branch tip.");
    return;
  }
  for (const issue of plan.close) {
    await api(`${repo}/issues/${issue}`, "--method", "PATCH", "-f", "state=closed",
      "-f", `state_reason=${result.kind === "success" ? "completed" : "not_planned"}`);
  }
}

if (import.meta.main) await main();
