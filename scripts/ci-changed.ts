import { isDeepStrictEqual } from "node:util";

const workflow = ".github/workflows/ci.yml";
const macPaths = {
  shortcuts: /^(scripts\/(macos-app-shortcuts|open-login-app\.sh|verify_login_apps\.sh)|nix\/(login-apps\.nix|modules\/home\/darwin\/login-apps\.nix)|\.config\/macos\/app-shortcuts\.toml)/,
  resource_controls_suite: /^(scripts\/(mac-resource-controls\.test\.ts|chrome-memory-saver\.ts|macos-generated\.ts|macos-private-access\.ts|ci-changed\.(sh|ts))|nix\/(modules\/darwin\/|flake\/(checks|hosts)\.nix)|flake\.lock|\.github\/actions\/install-nix\/)/,
  app_updates: /^(scripts\/(app-|verify_app_apply|nix-bump)|nix\/(apps\.nix|packages\/(apps|signed-by|default)|modules\/.*app-updates)|flake\.lock|\.github\/workflows\/app-updates\.yml)/,
  colima: /^(flake\.(nix|lock)|nix\/(tools\.nix|flake\/(checks|pkgs)\.nix|modules\/home\/darwin\/colima\.nix)|scripts\/(ci-changed\.(sh|ts)|colima-(local|plugin-links)\.sh))$/,
  seeds: /^(flake\.lock|scripts\/((verify_)?seed[-_]apps\.sh|seed-rename\.c)|nix\/packages\/(seeds\.json|(seeds|seed|dotfiles-seed|apps|signed-by)\.nix))/,
};
const smokeSuites = ["shortcuts", "resource_controls_suite", "colima"];

function read(program: string, ...args: string[]): string {
  const result = Bun.spawnSync([program, ...args], { stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${program} ${args[0]} failed`);
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(result.stdout);
}

function commit(ref: string): string {
  if (!ref) throw new Error("missing base commit");
  const sha = read("git", "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`).trim();
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(sha)) throw new Error("invalid commit ID");
  return sha;
}

function mapping(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("expected a workflow mapping");
  return value as Record<string, unknown>;
}

function macWorkflowChanged(base: string, head: string): boolean {
  const before = mapping(Bun.YAML.parse(read("git", "show", `${base}:${workflow}`)));
  const after = mapping(Bun.YAML.parse(read("git", "show", `${head}:${workflow}`)));
  const { jobs: beforeJobs, ...beforeShared } = before;
  const { jobs: afterJobs, ...afterShared } = after;
  const oldJobs = mapping(beforeJobs);
  const newJobs = mapping(afterJobs);
  const oldOutputs = mapping(mapping(oldJobs.nix).outputs);
  const newOutputs = mapping(mapping(newJobs.nix).outputs);
  if (mapping(newJobs.resource_controls).needs !== "nix" ||
      typeof newOutputs.resource_controls !== "string" ||
      smokeSuites.some((id) => typeof newOutputs[id] !== "string")) {
    throw new Error("unknown Mac job dependency");
  }
  // A shared job change (including adoption from the three standalone jobs)
  // exercises all three suites in the same allocation.
  return !isDeepStrictEqual(beforeShared, afterShared) ||
    !isDeepStrictEqual(oldJobs.resource_controls, newJobs.resource_controls) ||
    ["resource_controls", ...smokeSuites].some((id) => oldOutputs[id] !== newOutputs[id]);
}

function packagesChanged(base: string, head: string, system: string): boolean {
  const names: unknown = JSON.parse(read("nix", "eval", "--impure", "--json", "--file", "nix/changed.nix",
    "--argstr", "checkout", process.cwd(), "--argstr", "head", head, "--argstr", "system", system,
    "--argstr", "base", base, "names"));
  if (!Array.isArray(names) || !names.every((name) => typeof name === "string" && name.length > 0)) {
    throw new Error(`invalid package comparison for ${system}`);
  }
  for (const name of names) console.error(`${system}: ${JSON.stringify(name)}`);
  return names.length > 0;
}

function emit(macJobs: Record<string, boolean>, packages: boolean, linux: boolean, base = "") {
  const outputs = {
    ...macJobs,
    resource_controls: smokeSuites.some((id) => macJobs[id]),
    packages,
    linux,
    "packages-base": packages ? base : "",
    "linux-base": linux ? base : "",
  };
  for (const [id, value] of Object.entries(outputs)) console.log(`${id}=${value}`);
}

try {
  const ref = process.argv[2];
  if (ref === "--main") {
    // system.yml builds all packages after the merge.
    emit({
      shortcuts: true,
      resource_controls_suite: true,
      app_updates: false,
      colima: false,
      seeds: process.env.GITHUB_EVENT_NAME === "workflow_dispatch",
    }, false, false);
  } else {
    const base = commit(ref);
    const head = commit("HEAD");
    // NUL delimiters preserve spaces and newlines. Treat both sides of renames as changed.
    const diff = read("git", "diff", "--no-ext-diff", "--no-renames", "--name-only", "-z", base, head, "--");
    if (!diff.endsWith("\0") || diff === "\0" || diff.includes("\0\0")) throw new Error("empty or invalid file list");
    const paths = diff.slice(0, -1).split("\0");
    const smokeChanged = paths.includes(workflow) && macWorkflowChanged(base, head);
    const macJobs = Object.fromEntries(Object.entries(macPaths).map(([id, pattern]) => [
      id, (smokeChanged && smokeSuites.includes(id)) || paths.some((path) => pattern.test(path)),
    ]));
    const packages = packagesChanged(base, head, "aarch64-darwin");
    const linuxX86 = packagesChanged(base, head, "x86_64-linux");
    const linuxArm = packagesChanged(base, head, "aarch64-linux");
    emit(macJobs, packages, linuxX86 || linuxArm, base);
  }
} catch (error) {
  // Keep the base empty so each selected package job builds the full environment.
  console.error(`Cannot compare changes (${error instanceof Error ? error.message : String(error)}). Running all optional jobs.`);
  emit(Object.fromEntries(Object.keys(macPaths).map((id) => [id, true])), true, true);
}
