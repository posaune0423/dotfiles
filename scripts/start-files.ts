// Keep working-tree dependency hashes and the README's published pins in sync.
// --write regenerates both. --pin <mac|linux|windows> <System run ID> verifies and advances one pin.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), "utf8");
const write = (file: string, text: string) => writeFileSync(new URL(file, root), text);
const windows = "start/windows.ps1";
const unix = "start/unix.sh";
const windowsDependencies = [unix, "start/windows.winget"];
const pinsFile = "scripts/start-pins.json";
const repository = "posaune0423/dotfiles";

const jobs = {
  mac: { "Nix system build": "Build the system" },
  linux: {
    "Set up a clean Ubuntu (aarch64-linux)": "Install, activate, activate again, and roll back in a container",
    "Set up a clean Ubuntu (x86_64-linux)": "Install, activate, activate again, and roll back in a container",
  },
  windows: {
    "Set up a clean Windows (windows)": "Set up, check, and set up again",
    "Set up a clean Windows (linux)": "Set up, check, and set up again",
  },
};

type OS = keyof typeof jobs;
type Pin = { revision: string; run: number };
type Pins = Record<OS, Pin>;
type Step = { name: string; conclusion: string };
type Run = {
  workflowName: string;
  event: string;
  headBranch: string;
  headSha: string;
  jobs: (Step & { steps: Step[] })[];
};

export const sha256 = (content: string | Uint8Array) => createHash("sha256").update(content).digest("hex");

function command(argv: string[]): Buffer {
  const result = Bun.spawnSync(argv, { cwd: fileURLToPath(root), stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`Could not run ${argv.join(" ")}. Fetch main if the pinned commit is missing.`);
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

export function windowsWithHashes(script: string, hashFor: (file: string) => string): string {
  for (const file of windowsDependencies) {
    const entry = new RegExp(`(Path = '${RegExp.escape(file)}'; Sha256 = ')[0-9a-f]{64}(?=')`, "g");
    if ([...script.matchAll(entry)].length !== 1) throw new Error(`Expected one Windows hash for ${file}`);
    script = script.replace(entry, (_, prefix) => prefix + hashFor(file));
  }
  return script;
}

export function pinnedFile(revision: string, file: string): Buffer {
  if (!/^[a-f0-9]{40}$/.test(revision)) throw new Error(`Invalid setup revision: ${revision}`);
  return command(["git", "show", `${revision}:${file}`]);
}

function setupSection(pins: Pins): string {
  const source = "https://raw.githubusercontent.com/" + repository;
  const unixResume = "以前のセットアップで作ったcloneがある場合は、そのclone内で`--revision`を付けずに`sh start/unix.sh`を実行して再開できます。";
  function unixCommand({ revision }: Pin, hashCommand: string) {
    return `\`\`\`sh
sh -c '
  set -eu
  work=$(mktemp -d "\${TMPDIR:-/tmp}/dotfiles-setup.XXXXXX")
  cleanup() { rm -rf -- "$work"; }
  trap cleanup 0
  trap "exit 1" HUP INT TERM
  revision=${revision}
  curl -q -fsSL --proto "=https" --proto-redir "=https" \\
    "${source}/$revision/${unix}" -o "$work/unix.sh"
  printf "%s  %s\\n" "${sha256(pinnedFile(revision, unix))}" "$work/unix.sh" | ${hashCommand} -c -
  sh "$work/unix.sh" --revision "$revision"
'
\`\`\``;
  }
  const { revision } = pins.windows;
  const windowsScript = pinnedFile(revision, windows).toString();
  const hashFor = (file: string) => sha256(pinnedFile(revision, file));
  if (windowsWithHashes(windowsScript, hashFor) !== windowsScript) throw new Error("Windows pin has stale dependency hashes");
  const files = [windows, ...windowsDependencies].map((file) => `        '${file.split("/").at(-1)}' = '${hashFor(file)}'`).join("\n");
  const osLabels: Record<OS, string> = { mac: "Mac", linux: "Linux", windows: "Windows・WSL" };
  const systemRuns = new Map<number, string[]>();
  for (const os of Object.keys(osLabels) as OS[]) {
    const { run } = pins[os];
    systemRuns.set(run, [...(systemRuns.get(run) ?? []), osLabels[os]]);
  }
  const verificationLinks = [...systemRuns].map(([run, labels]) =>
    `[${labels.join(" / ")}](https://github.com/${repository}/actions/runs/${run})`).join(" · ");
  return `<details>
<summary>Mac(Apple Silicon)</summary>

App Storeにサインインして一度開き、ソフトウェアアップデートを済ませます。[Macの詳細](docs/new-mac.md)

${unixResume}

${unixCommand(pins.mac, "shasum -a 256")}

</details>

<details>
<summary>Linux(x86_64・aarch64)</summary>

\`curl\`と\`sha256sum\`を用意します。パッケージやNixの導入にsudoを使います。[Linux・NixOSの詳細](docs/new-linux.md)

${unixResume}

${unixCommand(pins.linux, "sha256sum")}

</details>

<details>
<summary>Windows 11</summary>

Windows Updateを済ませ、Microsoft Storeを一度開き、空き容量を35GB以上にします。管理者ではないPowerShellで実行します。[Windows・WSLの詳細](docs/new-windows.md)

WSL側に以前のcloneがある場合は、WSLの\`dotfiles\`ディストリビューションを開き、そのclone内で\`--revision\`を付けずに\`sh start/unix.sh\`を実行すると、WSL側のセットアップを再開できます。

\`\`\`powershell
& {
    $revision = '${revision}'
    $files = @{
${files}
    }
    $work = Join-Path ([IO.Path]::GetTempPath()) ([Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $work -ErrorAction Stop | Out-Null
    try {
        foreach ($name in $files.Keys) {
            $path = Join-Path $work $name
            curl.exe -q -fsSL --proto '=https' --proto-redir '=https' "${source}/$revision/start/$name" -o $path
            if ($LASTEXITCODE -ne 0 -or (Get-FileHash -LiteralPath $path -ErrorAction Stop).Hash -ne $files[$name]) {
                throw "Download or SHA-256 check failed: $name"
            }
        }
        powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $work 'windows.ps1') -Revision $revision
        if ($LASTEXITCODE -notin 0, 3010) { throw "Setup stopped ($LASTEXITCODE)." }
    } finally {
        Remove-Item -LiteralPath $work -Recurse -Force
    }
}
\`\`\`

</details>

検証済みのSystem実行 · ${verificationLinks}`;
}

function readmeWithPins(readme: string, pins: Pins): string {
  for (const os of Object.keys(jobs) as OS[]) {
    if (!/^[a-f0-9]{40}$/.test(pins[os].revision) || !Number.isSafeInteger(pins[os].run) || pins[os].run < 1) {
      throw new Error(`Invalid ${os} pin`);
    }
  }
  return generatedSection(readme, "SETUP", setupSection(pins));
}

function verifiedPin(os: OS, runId: string): Pin {
  if (!/^[1-9][0-9]*$/.test(runId) || !Number.isSafeInteger(Number(runId))) throw new Error("Expected a numeric System run ID");
  const run: Run = JSON.parse(command([
    "gh", "run", "view", runId, "--repo", repository, "--json", "workflowName,event,headBranch,headSha,jobs",
  ]).toString());
  if (run.workflowName !== "System" || run.headBranch !== "main" || !["push", "schedule", "workflow_dispatch"].includes(run.event)) {
    throw new Error("Select a System run on main");
  }
  for (const [name, step] of Object.entries(jobs[os])) {
    const job = run.jobs.find((job) => job.name === name);
    if (job?.conclusion !== "success" || !job.steps.some((entry) => entry.name === step && entry.conclusion === "success")) {
      throw new Error(`${name} did not successfully run ${step}`);
    }
  }
  return { revision: run.headSha, run: Number(runId) };
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const pins: Pins = JSON.parse(read(pinsFile));
  if (args[0] === "--pin" && args.length === 3 && Object.hasOwn(jobs, args[1])) {
    const os = args[1] as OS;
    pins[os] = verifiedPin(os, args[2]);
    const readme = readmeWithPins(read("README.md"), pins);
    write(pinsFile, JSON.stringify(pins, null, 2) + "\n");
    write("README.md", readme);
  } else if (args.length === 0 || (args.length === 1 && args[0] === "--write")) {
    const expected = {
      [windows]: windowsWithHashes(read(windows), (file) => sha256(readFileSync(new URL(file, root)))),
      "README.md": readmeWithPins(read("README.md"), pins),
    };
    for (const [file, content] of Object.entries(expected)) {
      if (content === read(file)) continue;
      if (args[0] === "--write") write(file, content);
      else {
        console.error(`[fail] ${file}: run bun scripts/start-files.ts --write`);
        process.exitCode = 1;
      }
    }
  } else {
    throw new Error("Usage: bun scripts/start-files.ts [--write | --pin <mac|linux|windows> <System run ID>]");
  }
}
