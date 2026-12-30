import { expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const workflowPath = ".github/workflows/ci.yml";
const workflow = readFileSync(join(import.meta.dir, "..", workflowPath), "utf8");
const { jobs } = Bun.YAML.parse(workflow) as {
  jobs: { nix: { steps: { id?: string; run?: string }[] } };
};
const jobIds = ["shortcuts", "resource_controls_suite", "app_updates", "colima", "seeds", "packages", "linux"];

type Scenario = {
  files?: Record<string, string>;
  baseWorkflow?: string;
  base?: string;
  diff?: "fail" | "invalid";
  nix?: "fail" | "invalid" | "changed";
  viaWorkflow?: boolean;
};

function select({ files = {}, baseWorkflow = workflow, base = "HEAD^", diff, nix, viaWorkflow }: Scenario) {
  const cwd = mkdtempSync(join(tmpdir(), "dotfiles-ci-selection-"));
  try {
    const env = {
      HOME: cwd,
      XDG_CONFIG_HOME: cwd,
      PATH: `${cwd}/bin:${dirname(process.execPath)}:${process.env.PATH}`,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.invalid",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.invalid",
      PR_BASE: base,
      DEFAULT_BRANCH: "main",
      GITHUB_REF_NAME: "1/merge",
      GITHUB_OUTPUT: join(cwd, "outputs"),
      ...(diff && { DIFF: diff }),
      ...(nix && { NIX_RESULT: nix }),
    };
    function put(path: string, contents: string, mode?: number) {
      const file = join(cwd, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, contents, { mode });
    }
    function run(...command: string[]) {
      const result = Bun.spawnSync(command, { cwd, env });
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout.toString();
    }
    const git = Bun.which("git")!;
    put("bin/git", `#!/bin/sh
if [ "$1" = diff ]; then
  case "$DIFF" in
    fail) exit 128 ;;
    invalid) printf 'not a NUL-terminated diff\\n'; exit 0 ;;
  esac
fi
exec "${git}" "$@"
`, 0o700);
    put("bin/nix", `#!/bin/sh
case "$NIX_RESULT" in
  fail) exit 1 ;;
  invalid) printf '%s\\n' '{"names": []}' ;;
  changed) echo '["example"]' ;;
  *) echo '[]' ;;
esac
`, 0o700);
    mkdirSync(join(cwd, "scripts"));
    for (const name of ["ci-changed.sh", "ci-changed.ts"]) {
      copyFileSync(join(import.meta.dir, name), join(cwd, "scripts", name));
    }
    put(workflowPath, baseWorkflow);
    run(git, "init", "-q", "--template=");
    run(git, "add", "--", workflowPath);
    run(git, "commit", "-qm", "base");
    for (const [path, contents] of Object.entries(files)) put(path, contents);
    run(git, "add", "--all", "--", ".github", ...Object.keys(files));
    run(git, "commit", "-qm", "head", "--allow-empty");

    let output: string;
    if (viaWorkflow) {
      const detect = jobs.nix.steps.find((step) => step.id === "changed")!.run!;
      run("bash", "-e", "-o", "pipefail", "-c", detect);
      output = readFileSync(env.GITHUB_OUTPUT, "utf8");
    } else {
      output = run("sh", "scripts/ci-changed.sh", base);
    }
    return Object.fromEntries(output.trim().split("\n").map((line) => line.split(/=(.*)/s).slice(0, 2))) as Record<string, string>;
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function selected(outputs: Record<string, string>) {
  for (const id of jobIds) expect(outputs[id]).toMatch(/^(true|false)$/);
  const needed = jobIds.filter((id) => outputs[id] === "true");
  expect(outputs.resource_controls).toBe(String(needed.some((id) =>
    ["shortcuts", "resource_controls_suite", "colima"].includes(id),
  )));
  return needed;
}

test.each([
  ["documentation", { "docs/example.md": "# Example\n" }, []],
  ["workflow comments", { [workflowPath]: `${workflow}\n# Comment\n` }, []],
  ["a Linux-only step", { [workflowPath]: workflow.replace("run: just lint", "run: just lint && true") }, []],
  ["a Mac step", { [workflowPath]: workflow.replace("run: sh scripts/verify_login_apps.sh", "run: sh scripts/verify_login_apps.sh && true") }, ["shortcuts", "resource_controls_suite", "colima"]],
  ["a Darwin module", { "nix/modules/darwin/example.nix": "changed\n" }, ["resource_controls_suite"]],
  ["a shortcut profile", { ".config/macos/app-shortcuts.toml": "changed\n" }, ["shortcuts"]],
  ["shared Nix input", { "flake.lock": "changed\n" }, ["resource_controls_suite", "app_updates", "colima", "seeds"]],
  ["workflow permissions", { [workflowPath]: workflow.replace("contents: read", "contents: read\n  checks: read") }, ["shortcuts", "resource_controls_suite", "colima"]],
] as const)("selects only the affected jobs for %s", (_name, files, jobs) => {
  expect(selected(select({ files }))).toEqual([...jobs]);
});

test.each([
  ["empty changes", { files: {} }],
  ["bad base", { base: "missing" }],
  ["failed merge-base in Actions", { base: "missing", viaWorkflow: true }],
  ["failed diff", { diff: "fail" }],
  ["unparseable diff", { diff: "invalid" }],
  ["unparseable workflow", { files: { [workflowPath]: "jobs: [\n" } }],
  ["missing base workflow", { baseWorkflow: "name: Old CI\n", files: { [workflowPath]: workflow } }],
  ["failed base evaluation", { nix: "fail" }],
  ["invalid package comparison", { nix: "invalid" }],
] as const)("runs everything when comparison is unknown (%s)", (_name, options) => {
  const outputs = select({ files: { "docs/example.md": "# Example\n" }, ...options });
  expect(selected(outputs)).toEqual(jobIds);
  expect(outputs["packages-base"]).toBe("");
  expect(outputs["linux-base"]).toBe("");
});

test("adopting the shared job selects all three suites without selecting package jobs", () => {
  const baseWorkflow = workflow.replace(/^  resource_controls:$/m, "  legacy_mac:").replace(/^      resource_controls:.*$/m, "");
  const outputs = select({ files: { [workflowPath]: workflow }, baseWorkflow, viaWorkflow: true });
  expect(selected(outputs)).toEqual(["shortcuts", "resource_controls_suite", "colima"]);
});

test("keeps the changed package builds for both platforms", () => {
  const outputs = select({ files: { "nix/tools.nix": "changed\n" }, nix: "changed", viaWorkflow: true });
  expect(selected(outputs)).toEqual(["colima", "packages", "linux"]);
  expect(outputs["packages-base"]).toMatch(/^[a-f0-9]{40}$/);
  expect(outputs["linux-base"]).toMatch(/^[a-f0-9]{40}$/);
});
