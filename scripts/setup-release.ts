// Build setup assets from Git blobs. Candidate assets are for isolated testing;
// only a complete System run on main can produce a release manifest.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const repository = "posaune0423/dotfiles";
const latest = "https://github.com/" + repository + "/releases/latest/download";
export const unixCommand = `curl -fsSL ${latest}/install.sh | sh`;
export const windowsCommand = `irm ${latest}/install.ps1 | iex`;
const payloads = {
  UNIX_SHA256: "scripts/install-unix.sh",
  WINDOWS_SHA256: "scripts/install-windows.ps1",
  WINGET_SHA256: "scripts/windows.winget",
};
const entries = ["install.sh", "install.ps1"];
const jobs = {
  "Nix system build": "Build the system",
  "NixOS (x86_64-linux)": "Boot it in a virtual machine",
  "NixOS (aarch64-linux)": "Boot it in a virtual machine",
  "Set up a clean Ubuntu (aarch64-linux)": "Install, activate, activate again, and roll back in a container",
  "Set up a clean Ubuntu (x86_64-linux)": "Install, activate, activate again, and roll back in a container",
  "Set up a clean Windows (windows)": "Set up, check, and set up again",
  "Set up a clean Windows (linux)": "Set up, check, and set up again",
};
type Step = { name: string; conclusion: string };
type Run = { workflowName: string; event: string; headBranch: string; headSha: string; conclusion: string; jobs: (Step & { steps: Step[] })[] };
type AgentsPin = { revision: string; treeSha256: string };

export const sha256 = (content: string | Uint8Array) => createHash("sha256").update(content).digest("hex");
const commit = /^[a-f0-9]{40}$/;
const digest = /^[a-f0-9]{64}$/;
const read = (file: string) => readFileSync(join(root, file), "utf8");

function command(argv: string[]): Buffer {
  const result = Bun.spawnSync(argv, { cwd: root, stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`Could not run ${argv.join(" ")}`);
  return result.stdout;
}

export function generatedSection(readme: string, name: string, body: string): string {
  const start = `<!-- BEGIN GENERATED ${name} -->\n`;
  const end = `\n<!-- END GENERATED ${name} -->`;
  const index = readme.indexOf(start);
  const after = readme.indexOf(end, index + start.length);
  if (index < 0 || after < 0) throw new Error(`Missing generated section: ${name}`);
  return readme.slice(0, index + start.length) + "\n" + body + "\n" + readme.slice(after);
}

export function pinnedFile(revision: string, file: string): Buffer {
  if (!commit.test(revision)) throw new Error(`Invalid setup revision: ${revision}`);
  return command(["git", "show", `${revision}:${file}`]);
}

function setupSection(): string {
  const retry = "Setup uses the release's commit. If an older or modified checkout already exists, setup stops and shows its path.";
  return `<details>
<summary>Mac (Apple silicon)</summary>

Open the App Store, sign in, and install macOS updates. [Mac setup](docs/new-mac.md)

\`\`\`sh
${unixCommand}
\`\`\`

${retry}

</details>

<details>
<summary>Linux (x86_64 and aarch64)</summary>

Requires \`curl\` and a user who can install packages with sudo. [Linux and NixOS setup](docs/new-linux.md)

\`\`\`sh
${unixCommand}
\`\`\`

${retry}

</details>

<details>
<summary>Windows 11</summary>

Run Windows Update, open the Microsoft Store once, and make sure you have at least 35 GB free. Open Windows PowerShell as a regular user. [Windows and WSL setup](docs/new-windows.md)

\`\`\`powershell
${windowsCommand}
\`\`\`

If setup requires a restart, it resumes with the same release when you sign in. ${retry}

</details>

[How setup verifies a release](docs/setup-release.md)`;
}

export function verifiedRevision(run: Run): string {
  if (run.workflowName !== "System" || run.headBranch !== "main" || run.conclusion !== "success" ||
    !["push", "schedule", "workflow_dispatch"].includes(run.event) || !commit.test(run.headSha)) {
    throw new Error("Select a successful System run on main");
  }
  for (const [jobName, stepName] of Object.entries(jobs)) {
    const job = run.jobs.find(({ name }) => name === jobName);
    if (job?.conclusion !== "success" || !job.steps.some(({ name, conclusion }) => name === stepName && conclusion === "success")) {
      throw new Error(`${jobName} did not successfully run ${stepName}`);
    }
  }
  return run.headSha;
}

export function generate(revision: string, output: string, systemRun: string | null = null) {
  const readBlob = (file: string) => pinnedFile(revision, file).toString();
  const agents: AgentsPin = JSON.parse(readBlob("scripts/setup-dotagents-pin.json"));
  if (!commit.test(agents.revision) || !digest.test(agents.treeSha256)) throw new Error("Invalid dotagents pin");
  const dotfilesTree = sha256(command(["git", "ls-tree", "-rz", "--full-tree", revision]));
  const files = Object.fromEntries(Object.values(payloads).map((file) => [file, sha256(pinnedFile(revision, file))]));
  const markers: Record<string, string> = {
    DOTFILES_REVISION: revision,
    DOTFILES_TREE_SHA256: dotfilesTree,
    DOTAGENTS_REVISION: agents.revision,
    DOTAGENTS_TREE_SHA256: agents.treeSha256,
    ...Object.fromEntries(Object.entries(payloads).map(([key, path]) => [key, files[path]])),
  };
  const assets = Object.fromEntries(entries.map((entry) => {
    const content = readBlob(entry).replace(/@([A-Z0-9_]+)@/g, (_, marker) => {
      if (!Object.hasOwn(markers, marker)) throw new Error(`Unknown setup marker in ${entry}: ${marker}`);
      return markers[marker];
    });
    if (entry.endsWith(".ps1") && !/^[\x20-\x7e\n]*$/.test(content)) throw new Error(`${entry} must be ASCII with LF endings`);
    return [entry, content];
  }));
  const manifest = {
    systemRun: systemRun ? `https://github.com/${repository}/actions/runs/${systemRun}` : null,
    dotfiles: { revision, treeSha256: dotfilesTree, files },
    dotagents: agents,
    assets: Object.fromEntries(Object.entries(assets).map(([name, content]) => [name, sha256(content)])),
  };
  mkdirSync(output, { recursive: true });
  for (const [name, content] of Object.entries(assets)) writeFileSync(join(output, name), content, { flag: "wx" });
  writeFileSync(join(output, "setup-manifest.json"), JSON.stringify(manifest, null, 2) + "\n", { flag: "wx" });
  return manifest;
}

if (import.meta.main) {
  const [mode, value, output, ...rest] = process.argv.slice(2);
  if (value && output && !rest.length && (mode === "--candidate" || mode === "--release")) {
    if (mode === "--candidate") {
      generate(value, output);
    } else {
      if (!/^[1-9][0-9]*$/.test(value)) throw new Error("Expected a numeric System run ID");
      const run = JSON.parse(command([
        "gh", "run", "view", value, "--repo", repository, "--json", "workflowName,event,headBranch,headSha,conclusion,jobs",
      ]).toString());
      generate(verifiedRevision(run), output, value);
    }
  } else if ((!mode || mode === "--write") && !value) {
    const body = read("README.md");
    const expected = generatedSection(body, "SETUP", setupSection());
    if (mode === "--write") writeFileSync(join(root, "README.md"), expected);
    else if (body !== expected) throw new Error("README setup section is stale. Run bun scripts/setup-release.ts --write");
  } else {
    throw new Error("Usage: bun scripts/setup-release.ts [--write | --candidate <commit> <output> | --release <System run ID> <output>]");
  }
}
