import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readSetupCommand, sha256, verifiedRevision } from "./setup-release";

const root = join(import.meta.dir, "..");
const work = mkdtempSync(join(tmpdir(), "dotfiles-release-test."));
writeFileSync(join(work, "case-probe"), "");
const caseInsensitive = existsSync(join(work, "CASE-PROBE"));
const repo = join(work, "dotfiles");
const agentRepo = join(work, "dotagents");
const release = join(work, "release");
const nextRelease = join(work, "next-release");
const readme = readFileSync(join(root, "README.md"), "utf8");
const shellLaunch = readSetupCommand(readme, "sh");
let revision: string;
let oldRevision: string;
let agentsRevision: string;
let nextRevision: string;
const requiredHook = { type: "command", command: "echo required", timeout: 2 };
const requiredGroup = { matcher: "^Bash$", hooks: [requiredHook] };
const setupEnv = {
  HOME: work,
  XDG_CONFIG_HOME: join(work, "config"),
  XDG_CACHE_HOME: join(work, "cache"),
  XDG_DATA_HOME: join(work, "data"),
  XDG_STATE_HOME: join(work, "state"),
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
};
const payloads = ["install.sh", "install.ps1", "scripts/setup-release.ts", "scripts/setup-dotagents.ts",
  "scripts/install-unix.sh", "scripts/install-windows.ps1", "scripts/windows.winget",
  "scripts/check-drift.ts", "scripts/check-drift/clone.ts", "scripts/check-drift/commands.ts",
  "scripts/check-drift/host.ts", "scripts/check-drift/inventory.ts", "scripts/check-drift/plist.ts",
  "scripts/check-drift/settings.ts"];

function run(argv: string[], cwd: string): string {
  const result = Bun.spawnSync(argv, { cwd, env: { ...process.env, ...setupEnv } });
  if (result.exitCode !== 0) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}
function write(directory: string, name: string, content: string, mode?: number) {
  const file = join(directory, name);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, { mode });
}
function commit(directory: string, title: string): string {
  run(["git", "add", "-A"], directory);
  run(["git", "-c", "user.name=posaune0423", "-c", "user.email=posaune0423@users.noreply.github.com",
    "commit", "--quiet", "-m", title], directory);
  return run(["git", "rev-parse", "HEAD"], directory);
}

beforeAll(() => {
  for (const directory of [repo, agentRepo]) {
    mkdirSync(directory);
    run(["git", "init", "--quiet", "-b", "main"], directory);
  }
  for (const directory of ["skills", "commands", "rules", "claude/agents", "codex/agents", "codex/hooks", "bots/skills/test-skill"]) {
    write(agentRepo, join(directory, "example"), "fixture\n");
  }
  for (const name of ["claude/CLAUDE.md", "codex/AGENTS.md"]) write(agentRepo, name, "# Fixture\n");
  for (const name of ["claude/settings.template.json", "codex/hooks.json"]) {
    write(agentRepo, name, JSON.stringify({ hooks: { PreToolUse: [requiredGroup] } }));
  }
  write(agentRepo, "bots/manifest.json", '{"bots":[{"id":"fixture-bot","skills":[{"name":"test-skill"}]}]}\n');
  write(agentRepo, ".gitignore", "node_modules/\n");
  write(agentRepo, "scripts/typography.ts", 'import "setup-dependency";\n');
  write(agentRepo, "claude/hooks/fix-ja-typography.ts",
    'import "../../scripts/typography.ts";\n' +
    'import { appendFileSync } from "node:fs";\n' +
    'appendFileSync(process.env.CALLS!, "hook checked\\n");\n' +
    'if (!Bun.file(new URL("../../node_modules/setup-marker", import.meta.url)).size) process.exit(1);\n');
  write(agentRepo, "package.json", '{"name":"dotagents-fixture"}\n');
  write(agentRepo, "bunfig.toml", 'preload = ["./setup-preload.ts"]\n');
  write(agentRepo, "setup-preload.ts", 'import { appendFileSync } from "node:fs"; appendFileSync(process.env.CALLS!, "preload ran\\n");\n');
  write(agentRepo, "bun.lock", '{"lockfileVersion":1,"workspaces":{"":{"name":"dotagents-fixture"}},"packages":{}}\n');
  agentsRevision = commit(agentRepo, "test: create synthetic dotagents");
  const tree = Bun.spawnSync(["git", "ls-tree", "-rz", "--full-tree", agentsRevision], { cwd: agentRepo }).stdout;
  write(repo, "fixture", "older version\n");
  oldRevision = commit(repo, "test: create an older dotfiles revision");
  write(repo, "scripts/setup-dotagents-pin.json", JSON.stringify({ revision: agentsRevision, treeSha256: sha256(tree) }));
  for (const name of payloads) {
    mkdirSync(dirname(join(repo, name)), { recursive: true });
    if (name === "scripts/install-unix.sh") {
      // Select the macOS system state without reading the runner's real generation.
      write(repo, name, readFileSync(join(root, name), "utf8").replaceAll("/run/current-system", '"$TEST_SYSTEM_GENERATION"'));
    } else {
      copyFileSync(join(root, name), join(repo, name));
    }
  }
  write(repo, "scripts/agent-clis.sh", '#!/bin/sh\nprintf "agents %s\\n" "$*" >> "$CALLS"\n');
  write(repo, "scripts/test-overwrite.ts", `import * as drift from "./check-drift";
const decision = drift.confirmSetupOverwrite({
  findings: [{ area: "settings", state: "drift", overwritten: true, text: "KeyRepeat differs" }],
  scope: "fixture",
});
if (decision.text) console.error(decision.text);
process.exit(decision.go ? 0 : 1);
`);
  revision = commit(repo, "test: create the candidate setup release");
  run([process.execPath, "scripts/setup-release.ts", "--candidate", revision, release], repo);
  write(repo, "fixture", "new release\n");
  nextRevision = commit(repo, "test: publish a newer setup release");
  run([process.execPath, "scripts/setup-release.ts", "--candidate", nextRevision, nextRelease], repo);
});
afterAll(() => rmSync(work, { recursive: true, force: true }));

function setupFixture(system: "Darwin" | "Linux" = "Linux") {
  const testRoot = mkdtempSync(join(work, "run."));
  const home = join(testRoot, "home");
  const bin = join(testRoot, "bin");
  const calls = join(testRoot, "calls");
  const temp = join(testRoot, "temp");
  const dotfiles = join(home, "ghq/github.com/posaune0423/dotfiles");
  const agents = join(home, "ghq/github.com/posaune0423/dotagents");
  mkdirSync(home);
  mkdirSync(temp);
  writeFileSync(calls, "");
  const command = (name: string, script: string) => write(bin, name, "#!/bin/sh\nset -eu\n" + script + "\n", 0o755);
  command("id", 'if [ "$1" = -u ]; then echo 500; else echo fixture; fi');
  command("uname", `case "\${1:-}" in -s) echo ${system} ;; -m) echo ${system === "Darwin" ? "arm64" : "x86_64"} ;; *) echo fixture ;; esac`);
  command("xcode-select", 'if [ "${XCODE_MISSING:-}" = 1 ]; then exit 1; fi');
  command("xz", "exit 0");
  command("sudo", "exit 0");
  command("pkgutil", 'echo "Developer ID Installer: Homebrew (927JGANW46)"');
  command("git", 'exec /usr/bin/git "$@"');
  command("curl", `echo 'curl' >> "$CALLS"
url=
target=
while [ "$#" -gt 0 ]; do
  case "$1" in https://*) url="$1" ;; -o) shift; target="$1" ;; esac
  shift
done
case "$url" in
  https://github.com/posaune0423/dotfiles/releases/latest/download/install.sh)
    if [ "\${FETCH_MODE:-}" = unreachable ]; then echo 'curl: (22) not found' >&2; exit 22; fi
    cat "$RELEASE/install.sh" ;;
  https://github.com/posaune0423/dotfiles/releases/download/setup-${revision}/install.sh)
    cat "${release}/install.sh" ;;
  https://raw.githubusercontent.com/posaune0423/dotfiles/${revision}/scripts/install-unix.sh | https://raw.githubusercontent.com/posaune0423/dotfiles/${nextRevision}/scripts/install-unix.sh)
    cp "$REPO/scripts/install-unix.sh" "$target"
    if [ "\${FETCH_MODE:-}" = corrupt ]; then echo tampered >> "$target"; fi ;;
  https://github.com/Homebrew/brew/releases/download/*/Homebrew.pkg)
    touch "$target" ;;
  *) echo "unexpected fixture download $url" >&2; exit 22 ;;
esac`);
  const shaProgram = Bun.which("sha256sum", { PATH: "/usr/bin:/bin" }) ?? "/usr/bin/shasum -a 256";
  const brewHash = /^HOMEBREW_SHA256=(.+)$/m.exec(readFileSync(join(repo, "scripts/install-unix.sh"), "utf8"))?.[1];
  command("sha256sum", `case "$1" in */Homebrew.pkg.unchecked) printf '%s  %s\\n' '${brewHash}' "$1";; *) exec ${shaProgram} "$@";; esac`);
  command("bun", `if [ "$1" = install ]; then
  echo 'agent dependencies' >> "$CALLS"
  if [ "\${CHECK_BUN_CONFIG:-}" = 1 ]; then
    (
      shift 3
      probe=$(mktemp -d)
      printf '{"name":"setup-probe","scripts":{"postinstall":"echo unexpected lifecycle"}}\\n' > "$probe/package.json"
      printf 'invalid =\\n' > "$probe/bunfig.toml"
      "${process.execPath}" install --cwd "$probe" "$@" > "$probe/install.log"
      if grep -q 'unexpected lifecycle' "$probe/install.log"; then exit 1; fi
    )
  fi
  mkdir -p "$3/node_modules"
  echo ok > "$3/node_modules/setup-marker"
  mkdir -p "$3/node_modules/setup-dependency"
  printf '{"main":"index.js"}\n' > "$3/node_modules/setup-dependency/package.json"
  echo 'export {};' > "$3/node_modules/setup-dependency/index.js"
else
  exec "${process.execPath}" "$@"
fi`);
  command("nix", `case "$1" in
  shell) command -v bun ;;
  run)
    echo "$*" >> "$CALLS"
    test -d "$DOTFILES_BUILD_DIR" || mkdir -p "$DOTFILES_BUILD_DIR"
    case "$2" in
      .#build) if [ "\${FAIL_BUILD:-}" = 1 ]; then exit 99; fi ;;
      .#apply)
        if [ "\${EXISTING_MAC_SETTINGS:-}" = 1 ] && [ "\${4:-}" = --confirm-overwrite ]; then
          "${process.execPath}" --config=/dev/null scripts/test-overwrite.ts
        fi
        if [ "\${FAIL_APPLY:-}" = 1 ]; then exit 98; fi
        echo activated >> "$CALLS"
        test -f "$PWD/scripts/install-unix.sh" ;;
    esac ;;
esac`);
  const env = { ...setupEnv, HOME: home, XDG_CONFIG_HOME: join(testRoot, "config"), TMPDIR: temp,
    PATH: `${bin}:/usr/bin:/bin`, USER: "fixture",
    TEST_SYSTEM_GENERATION: join(testRoot, "system-generation"),
    REPO: repo, RELEASE: release, CALLS: calls, DOTFILES_REPOSITORY: repo, DOTFILES_AGENTS_REPOSITORY: agentRepo };
  const start = (extra: Record<string, string> = {}, entry = shellLaunch, answer?: string) => {
    const command = ["/bin/sh", "-c", entry];
    return Bun.spawnSync(answer === undefined ? command :
      [process.execPath, "--config=/dev/null", "--no-env-file", "--no-install",
        join(root, "scripts/setup-test-terminal.ts"), answer, ...command], {
      cwd: testRoot, env: { ...env, ...extra }, stdin: "ignore", timeout: 15_000,
    });
  };
  return { start, home, env, calls, dotfiles, agents };
}

describe("Codex hook preflight", () => {
  const pinnedShape = {
    PreToolUse: [
      { ...requiredGroup, hooks: [requiredHook, requiredHook, requiredHook] },
      { matcher: "^(apply_patch|Bash)$", hooks: [requiredHook] },
    ],
    UserPromptSubmit: [{ hooks: [requiredHook] }],
  };

  function check(hooks: Record<string, unknown>) {
    const home = mkdtempSync(join(work, "hook-preflight."));
    const source = join(home, "dotagents-source");
    for (const name of ["skills", "commands", "rules", "claude/agents", "claude/hooks", "codex/agents", "codex/hooks"]) {
      mkdirSync(join(source, name), { recursive: true });
    }
    for (const name of ["claude/CLAUDE.md", "codex/AGENTS.md"]) write(source, name, "# Fixture\n");
    write(source, "claude/settings.template.json", JSON.stringify({ hooks: pinnedShape }));
    write(source, "codex/hooks.json", JSON.stringify({ hooks }));
    const result = Bun.spawnSync([process.execPath, "--config=/dev/null", "--no-env-file", "--no-install",
      join(root, "scripts/setup-dotagents.ts"), "--check-targets", join(home, "dotagents"), source], {
      cwd: home, env: { ...setupEnv, HOME: home },
    });
    return { code: result.exitCode, error: result.stderr.toString() };
  }

  test.each([
    ["pinned shape", pinnedShape],
    ["optional group fields and other handler types", {
      ...pinnedShape,
      Stop: [{}, { hooks: [] }, { hooks: [
        { type: "mcp_tool", server: "fixture", tool: "check" },
        { type: "future-handler" },
      ] }],
    }],
  ] as const)("accepts %s", (_name, hooks) => {
    expect(check(hooks)).toEqual({ code: 0, error: "" });
  });

  test.each([
    ["null group", { PreToolUse: [null] }, "hooks.PreToolUse[0]"],
    ["null handler", { PreToolUse: [{ hooks: [null] }] }, "hooks.PreToolUse[0].hooks[0]"],
    ["numeric command", { PreToolUse: [{ hooks: [{ type: "command", command: 42 }] }] }, "hooks.PreToolUse[0].hooks[0].command"],
    ["mixed groups and handlers in another event", {
      ...pinnedShape,
      UserPromptSubmit: [requiredGroup, { hooks: [requiredHook, null] }],
    }, "hooks.UserPromptSubmit[1].hooks[1]"],
    ["non-array event", { ...pinnedShape, Stop: null }, "hooks.Stop"],
    ["non-array handler list", { PreToolUse: [{ hooks: null }] }, "hooks.PreToolUse[0].hooks"],
    ["missing handler type", { PreToolUse: [{ hooks: [{}] }] }, "hooks.PreToolUse[0].hooks[0].type"],
    ["empty PreToolUse array", { PreToolUse: [] }, "no Codex hook registration"],
  ] as const)("rejects %s", (_name, hooks, location) => {
    const result = check(hooks);
    expect(result.code).toBe(1);
    expect(result.error).toContain(location);
    if (location.startsWith("hooks.")) expect(result.error).toContain(`codex/hooks.json: ${location} `);
  });
});

test("README shows the release commands with no local prerequisites beyond the shell and downloader", () => {
  expect(shellLaunch).toBe("curl -fsSL https://github.com/posaune0423/dotfiles/releases/latest/download/install.sh | sh");
  expect(readSetupCommand(readme, "powershell")).toBe("irm https://github.com/posaune0423/dotfiles/releases/latest/download/install.ps1 | iex");
  const setup = readme.split(/^## /m).find((chapter) => chapter.startsWith("Setup\n"))!;
  expect(setup.replace(/<!-- .* -->\n/g, "").split("\n").filter(Boolean)).toEqual([
    "Setup", "macOS / Linux", "\x60\x60\x60sh", shellLaunch, "\x60\x60\x60",
    "Windows", "\x60\x60\x60powershell", readSetupCommand(readme, "powershell"), "\x60\x60\x60",
  ]);
  expect(() => readSetupCommand(readme.replace(shellLaunch, `${shellLaunch}\n${shellLaunch}`), "sh")).toThrow();
  expect(() => readSetupCommand(readme.replace("## Setup\n", "## Setup\nTemporary instructions\n"), "sh")).toThrow();
  expect(readFileSync(join(release, "install.ps1"), "utf8")).toMatch(/^[\x20-\x7e\n]*$/);
});

test("both entries and the manifest pin the same source trees and checked payloads", () => {
  const manifest = JSON.parse(readFileSync(join(release, "setup-manifest.json"), "utf8"));
  expect(manifest.systemRun).toBeNull();
  expect(manifest.dotfiles.revision).toBe(revision);
  expect(manifest.dotagents.revision).toBe(agentsRevision);
  for (const entry of ["install.sh", "install.ps1"]) {
    const content = readFileSync(join(release, entry), "utf8");
    for (const pin of [revision, agentsRevision, manifest.dotfiles.treeSha256, manifest.dotagents.treeSha256]) {
      expect(content).toContain(pin);
    }
    expect(content).not.toMatch(/@[A-Z0-9_]+@/);
    expect(sha256(content)).toBe(manifest.assets[entry]);
  }
  for (const [path, hash] of Object.entries(manifest.dotfiles.files)) {
    expect(sha256(readFileSync(join(repo, path)))).toBe(hash);
  }
});

test("the release curl fixture serves the pinned Unix installer without Git on PATH", () => {
  const bin = join(work, "downloader");
  mkdirSync(bin);
  symlinkSync("/bin/cat", join(bin, "cat"));
  const expected = readFileSync(join(repo, "scripts/install-unix.sh"));
  const assets = join(work, "download-assets");
  write(assets, "install-unix.sh", expected.toString());
  copyFileSync(join(release, "install.sh"), join(assets, "install.sh"));
  const destination = join(bin, "verified.sh");
  const result = Bun.spawnSync(["/bin/sh", join(root, "scripts/setup-fixture-curl.sh"), "-o", destination,
    `https://raw.githubusercontent.com/posaune0423/dotfiles/${revision}/scripts/install-unix.sh`], {
    env: { ...setupEnv, PATH: bin, SETUP_FIXTURE_ASSETS: assets, SETUP_FIXTURE_REVISION: revision },
  });
  expect({ code: result.exitCode, error: result.stderr.toString() }).toEqual({ code: 0, error: "" });
  expect(readFileSync(destination)).toEqual(expected);
});

test("release generation refuses a failed or incomplete System run", () => {
  const run = { workflowName: "System", event: "push", headBranch: "main", headSha: "a".repeat(40), conclusion: "success", jobs: [] };
  expect(() => verifiedRevision(run)).toThrow("Nix system build");
  expect(() => verifiedRevision({ ...run, headBranch: "topic" })).toThrow("System run on main");
  expect(() => verifiedRevision({ ...run, conclusion: "cancelled" })).toThrow("System run on main");
});

test("the setup terminal keeps stdin at EOF and answers a split prompt through /dev/tty", () => {
  const result = Bun.spawnSync([process.execPath, "--config=/dev/null", "--no-env-file", "--no-install",
    join(root, "scripts/setup-test-terminal.ts"), "yes", "/bin/sh", "-eu", "-c", `
      if read original; then exit 90; fi
      test -t 1 && test -t 2 || exit 91
      awk 'BEGIN { for (i = 0; i < 13000; i++) printf "padding" }'
      printf 'Go on? ' >/dev/tty
      sleep 0.05
      printf '[y/N] ' >/dev/tty
      read answer </dev/tty
      printf 'answer=%s\n' "$answer" >&2
      exit 42
    `], { env: setupEnv, stdin: "ignore", timeout: 5000 });
  expect(result.exitCode).toBe(42);
  expect(result.stdout.toString()).toBe("padding".repeat(13000) + "Go on? [y/N] yes\r\nanswer=yes\r\n");
  expect(result.stderr.toString()).toBe("");
});

test("the setup terminal preserves named and numeric signal exit statuses", () => {
  // SIGEMT on macOS and a real-time signal on Linux appear as numbers in Bun.
  const numericSignal = process.platform === "darwin" ? 7 : 40;
  for (const [signal, exitCode] of [["TERM", 241], [String(numericSignal), 256 - numericSignal]] as const) {
    const result = Bun.spawnSync([process.execPath, "--config=/dev/null", "--no-env-file", "--no-install",
      join(root, "scripts/setup-test-terminal.ts"), "yes", "/bin/sh", "-c", 'kill -"$1" "$$"', "probe", signal],
    { env: setupEnv, stdin: "ignore", timeout: 5000 });
    expect({ code: result.exitCode, error: result.stderr.toString() }).toEqual({ code: exitCode, error: "" });
  }
});

describe("the new README command", () => {
  for (const system of ["Darwin", "Linux"] as const) {
    test(`${system} times a fresh setup and a repeat`, () => {
      const fixture = setupFixture(system);
      for (const attempt of ["first", "repeat"]) {
        const start = performance.now();
        const result = fixture.start();
        const elapsed = Math.round(performance.now() - start);
        expect({ code: result.exitCode, error: result.stderr.toString() }).toEqual({ code: 0, error: "" });
        if (process.env.DOTFILES_SETUP_TEST_TIMINGS === "1") {
          console.log(`${system} ${attempt} fixture: ${elapsed} ms\n${result.stdout.toString().split("\n").filter((line) => line.startsWith("[time]")).join("\n")}`);
        }
      }
    }, 20_000);
    test(`${system} installs from a fresh home and resumes an interrupted build`, () => {
      const fixture = setupFixture(system);
      const failed = fixture.start({ FAIL_BUILD: "1" });
      expect(failed.exitCode).toBe(99);
      expect(failed.stdout.toString()).toContain("==> build");
      expect(existsSync(join(fixture.home, ".claude/hooks"))).toBe(false);
      for (const expected of [0, 0]) {
        const resumed = fixture.start();
        expect({ code: resumed.exitCode, error: resumed.stderr.toString() }).toEqual({ code: expected, error: "" });
        expect(resumed.stdout.toString()).toContain("[ok] done.");
      }
      expect(run(["git", "rev-parse", "HEAD"], fixture.dotfiles)).toBe(revision);
      expect(run(["git", "rev-parse", "HEAD"], fixture.agents)).toBe(agentsRevision);
      expect(run(["git", "status", "--porcelain"], fixture.dotfiles)).toBe("");
      expect(run(["git", "status", "--porcelain"], fixture.agents)).toBe("");
      expect(existsSync(join(fixture.dotfiles, "result"))).toBe(false);
      expect(readlinkSync(join(fixture.home, ".claude/hooks"))).toBe(join(fixture.agents, "claude/hooks"));
      expect(readlinkSync(join(fixture.home, ".codex/hooks.json"))).toBe(join(fixture.agents, "codex/hooks.json"));
      expect(JSON.parse(readFileSync(join(fixture.home, ".claude/settings.json"), "utf8")).hooks.PreToolUse).toHaveLength(1);
      expect(readFileSync(fixture.calls, "utf8").match(/^agent dependencies$/gm)).toHaveLength(3);
    }, 20_000);
  }

  test("setup needs a terminal before requesting Apple's command line tools", () => {
    const fixture = setupFixture("Darwin");
    const result = fixture.start({ XCODE_MISSING: "1" });
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("Apple command line tools require approval; run setup from a terminal");
    expect(existsSync(fixture.dotfiles)).toBe(false);
  });

  for (const stage of ["BUILD", "APPLY"] as const) {
    test(`an interrupted ${stage.toLowerCase()} resumes from the same release after latest advances`, () => {
      const fixture = setupFixture();
      expect(fixture.start({ [`FAIL_${stage}`]: "1" }).exitCode).toBe(stage === "BUILD" ? 99 : 98);
      expect(existsSync(join(fixture.home, ".claude/hooks"))).toBe(false);
      write(fixture.agents, "user-work", "local changes\n");
      const result = fixture.start({ RELEASE: nextRelease });
      expect(result.exitCode).toBe(1);
      const error = result.stderr.toString();
      expect(error).toContain(nextRevision);
      expect(error).toContain("just build");
      const resume = error.split("\n").map((line) => line.trim()).find((line) => line.startsWith("curl "));
      expect(resume).toContain(`/releases/download/setup-${revision}/install.sh | sh`);
      expect(run(["git", "rev-parse", "HEAD"], fixture.dotfiles)).toBe(revision);
      const blocked = fixture.start({ RELEASE: nextRelease }, resume!);
      expect(blocked.exitCode).toBe(1);
      expect(blocked.stderr.toString()).toContain("uncommitted files");
      expect(readFileSync(join(fixture.agents, "user-work"), "utf8")).toBe("local changes\n");
      rmSync(join(fixture.agents, "user-work"));
      const resumed = fixture.start({ RELEASE: nextRelease }, resume!);
      expect(resumed.stdout.toString()).toContain("[ok] done.");
      expect(resumed.exitCode).toBe(0);
      expect(readlinkSync(join(fixture.home, ".claude/hooks"))).toBe(join(fixture.agents, "claude/hooks"));
    }, 20_000);
  }

  test("only the macOS overwrite plan warns that hand-edited values will be overwritten", () => {
    for (const [system, alreadyApplied] of [["Darwin", false], ["Darwin", true], ["Linux", false]] as const) {
      const fixture = setupFixture(system);
      if (alreadyApplied) writeFileSync(fixture.env.TEST_SYSTEM_GENERATION, "");
      const result = fixture.start();
      expect(result.exitCode).toBe(0);
      const overwrite = system === "Darwin" && !alreadyApplied;
      expect(readFileSync(fixture.calls, "utf8").includes(".#apply -- --confirm-overwrite")).toBe(overwrite);
      expect(result.stdout.toString().includes("overwrite settings you changed by hand")).toBe(overwrite);
    }
  }, 20_000);

  for (const answer of ["yes", "no", "", undefined]) {
    test(`first Mac apply with existing settings and consent ${JSON.stringify(answer)}`, () => {
      const fixture = setupFixture("Darwin");
      const result = fixture.start({ EXISTING_MAC_SETTINGS: "1" }, shellLaunch, answer);
      const output = result.stdout.toString() + result.stderr.toString();
      expect(result.exitCode).toBe(answer === "yes" ? 0 : 1);
      expect(readFileSync(fixture.calls, "utf8").includes("activated")).toBe(answer === "yes");
      expect(output.includes("Go on? [y/N]")).toBe(answer !== undefined);
      if (answer === undefined) expect(output).toContain("run setup from a terminal");
    }, 20_000);
  }

  test("setup never runs the caller's or dotagents' Bun preload", () => {
    const fixture = setupFixture();
    write(dirname(fixture.home), "bunfig.toml", 'preload = ["./setup-preload.ts"]\n');
    copyFileSync(join(agentRepo, "setup-preload.ts"), join(dirname(fixture.home), "setup-preload.ts"));
    expect(fixture.start().exitCode).toBe(0);
    const calls = readFileSync(fixture.calls, "utf8");
    expect(calls).toContain("hook checked");
    expect(calls).not.toContain("preload ran");
  });

  test("dependency installs do not read a user Bun configuration", () => {
    const fixture = setupFixture();
    write(fixture.home, ".bunfig.toml", "invalid =\n");
    write(fixture.env.XDG_CONFIG_HOME, ".bunfig.toml", "invalid =\n");
    const result = fixture.start({ CHECK_BUN_CONFIG: "1" });
    expect({ code: result.exitCode, error: result.stderr.toString() }).toEqual({ code: 0, error: "" });
  });

  test("Claude preferences and extra hooks survive a repeat, while missing or changed hooks stop it", () => {
    const fixture = setupFixture();
    expect(fixture.start().exitCode).toBe(0);
    const file = ".claude/settings.json";
    const extraHook = { type: "command", command: "echo extra" };
    for (const [group, succeeds] of [
      [{ ...requiredGroup, hooks: [{ timeout: 2, command: "echo required", type: "command" }, extraHook] }, true],
      [{ ...requiredGroup, hooks: [extraHook] }, false],
      [{ ...requiredGroup, hooks: [{ ...requiredHook, timeout: 1 }] }, false],
    ] as const) {
      const userSettings = JSON.stringify({
        model: "fixture-model", permissions: { allow: ["Read"] },
        hooks: { PreToolUse: [group], SessionStart: [{ hooks: [extraHook] }] },
      });
      write(fixture.home, file, userSettings);
      const result = fixture.start();
      expect(result.exitCode).toBe(succeeds ? 0 : 1);
      if (!succeeds) {
        expect(result.stderr.toString()).toContain("PreToolUse");
        expect(result.stderr.toString()).toContain("echo required");
        expect(result.stderr.toString()).toContain("claude/settings.template.json");
      }
      expect(readFileSync(join(fixture.home, file), "utf8")).toBe(userSettings);
    }
  }, 20_000);
  test("an old, dirty, or assume-unchanged checkout is left untouched", () => {
    const fixture = setupFixture();
    expect(fixture.start().exitCode).toBe(0);
    write(fixture.dotfiles, "local-edit", "keep me");
    const dirty = fixture.start();
    expect(dirty.exitCode).toBe(1);
    expect(dirty.stderr.toString()).toContain("uncommitted files");
    expect(readFileSync(join(fixture.dotfiles, "local-edit"), "utf8")).toBe("keep me");
    rmSync(join(fixture.dotfiles, "local-edit"));
    run(["git", "update-index", "--assume-unchanged", "fixture"], fixture.dotfiles);
    write(fixture.dotfiles, "fixture", "hidden edit");
    const changed = fixture.start();
    expect(changed.exitCode).toBe(1);
    expect(changed.stderr.toString()).toContain("tracked files differ");
    expect(readFileSync(join(fixture.dotfiles, "fixture"), "utf8")).toBe("hidden edit");
    run(["git", "update-index", "--no-assume-unchanged", "fixture"], fixture.dotfiles);
    run(["git", "checkout", "--force", oldRevision], fixture.dotfiles);
    const old = fixture.start();
    expect(old.exitCode).toBe(1);
    expect(old.stderr.toString()).toContain(`at ${oldRevision}; this release requires ${revision}`);
    expect(run(["git", "rev-parse", "HEAD"], fixture.dotfiles)).toBe(oldRevision);
  }, 20_000);

  test("tampered payload and curl failure never enter setup", () => {
    const fixture = setupFixture();
    const corrupt = fixture.start({ FETCH_MODE: "corrupt" });
    expect(corrupt.exitCode).toBe(1);
    expect(corrupt.stderr.toString()).toContain("wrong SHA-256");
    const unavailable = fixture.start({ FETCH_MODE: "unreachable" });
    expect(unavailable.stderr.toString()).toContain("curl: (22)");
    expect(unavailable.stdout.toString()).toBe("");
    expect(existsSync(fixture.dotfiles)).toBe(false);
    expect(readFileSync(fixture.calls, "utf8").trim().split("\n")).toEqual(["curl", "curl", "curl"]);
  });

  test("an existing agent link target is kept and no other link is installed", () => {
    const fixture = setupFixture();
    write(fixture.home, ".codex/hooks.json", "owner config");
    const result = fixture.start();
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain("dotagents setup stopped at existing");
    expect(readFileSync(join(fixture.home, ".codex/hooks.json"), "utf8")).toBe("owner config");
    expect(existsSync(join(fixture.home, ".claude/hooks"))).toBe(false);
  });

  test("modified or missing existing dotagents dependencies stop before running a hook", () => {
    const fixture = setupFixture();
    expect(fixture.start().exitCode).toBe(0);
    const marker = join(fixture.agents, "node_modules/setup-marker");
    for (const changed of ["modified\n", null]) {
      if (changed === null) rmSync(marker);
      else writeFileSync(marker, changed);
      writeFileSync(fixture.calls, "");
      const result = fixture.start();
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain("dotagents dependencies differ from a clean install");
      expect(readFileSync(fixture.calls, "utf8")).not.toMatch(/hook checked|\.#build|\.#apply/);
      expect(existsSync(marker) ? readFileSync(marker, "utf8") : null).toBe(changed);
    }
  }, 20_000);

  for (const name of ["node_modules", "Node_Modules"]) {
    test.skipIf(name === "Node_Modules" && !caseInsensitive)(`ignored scripts/${name} cannot shadow verified dependencies`, () => {
      const fixture = setupFixture();
      expect(fixture.start().exitCode).toBe(0);
      const nested = `scripts/${name}/setup-dependency`;
      const shadow = 'require("node:fs").appendFileSync(process.env.CALLS, "nested dependency executed\\n");\n';
      write(fixture.agents, `${nested}/package.json`, '{"main":"index.js"}\n');
      write(fixture.agents, `${nested}/index.js`, shadow);
      expect(run(["git", "status", "--porcelain"], fixture.agents)).toBe("");
      expect(readFileSync(Bun.resolveSync("setup-dependency", join(fixture.agents, "scripts")), "utf8")).toBe(shadow);
      writeFileSync(fixture.calls, "");
      const result = fixture.start();
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain("unverified nested node_modules");
      expect(readFileSync(fixture.calls, "utf8")).not.toMatch(/nested dependency executed|hook checked|\.#build|\.#apply/);
      expect(readFileSync(join(fixture.agents, nested, "index.js"), "utf8")).toBe(shadow);
    }, 20_000);
  }

  test("only a local bot declared by dotagents receives bot-only skills", () => {
    const fixture = setupFixture();
    write(fixture.home, ".orca/bots/known/bot.json", '{"id":"fixture-bot"}');
    write(fixture.home, ".orca/bots/other/bot.json", '{"id":"elsewhere"}');
    expect(fixture.start().exitCode).toBe(0);
    expect(readlinkSync(join(fixture.home, ".orca/bots/known/skills/test-skill"))).toBe(join(fixture.agents, "bots/skills/test-skill"));
    expect(existsSync(join(fixture.home, ".orca/bots/other/skills"))).toBe(false);
    expect(existsSync(join(fixture.home, ".agents/skills/test-skill"))).toBe(false);
  });
});

test("verified CLI setup preserves the Codex helper and user runtime state and refuses a wrong digest", () => {
  const fixture = setupFixture();
  const files = mkdtempSync(join(work, "vendor."));
  write(files, "claude", "#!/bin/sh\necho 'Claude fixture'\n", 0o755);
  write(files, "package/bin/codex", `#!/bin/sh
set -eu
runtime="\${CODEX_HOME:-$HOME/.codex}/tmp/arg0-linux"
mkdir -p "$runtime"
slot="$(mktemp -d "$runtime/codex-arg0.XXXXXX")"
ln -s "$0" "$slot/apply_patch"
echo 'Codex fixture'
`, 0o755);
  write(files, "package/bin/codex-code-mode-host", "#!/bin/sh\nexit 0\n", 0o755);
  run(["tar", "-czf", join(files, "codex.tar.gz"), "bin"], join(files, "package"));
  const script = readFileSync(join(root, "scripts/agent-clis.sh"), "utf8").replace(
    /(Linux-x86_64\)[\s\S]*?claude_sha256=)[a-f0-9]{64}([\s\S]*?codex_sha256=)[a-f0-9]{64}/,
    (_, claude, codex) => claude + sha256(readFileSync(join(files, "claude"))) + codex + sha256(readFileSync(join(files, "codex.tar.gz"))),
  );
  write(files, "agent-clis.sh", script);
  write(fixture.env.PATH.split(":")[0], "curl", `#!/bin/sh
set -eu
for flag do
  case "$flag" in https://*) url="$flag" ;; esac
done
for target do :; done
case "$url" in
  https://downloads.claude.ai/*/linux-x64/claude) cp "$FIXTURE/claude" "$target" ;;
  https://github.com/openai/codex/releases/download/*/codex-package-x86_64-unknown-linux-musl.tar.gz)
    cp "$FIXTURE/codex.tar.gz" "$target"
    if [ "\${CORRUPT:-}" = 1 ]; then echo tampered >> "$target"; fi ;;
  *) exit 99 ;;
esac\n`, 0o755);
  const agentClis = (mode: string, extra: Record<string, string> = {}) =>
    Bun.spawnSync(["/bin/sh", join(files, "agent-clis.sh"), mode], {
      env: { ...fixture.env, FIXTURE: files, ...extra }, stdin: "ignore",
    });
  const bad = agentClis("--install-verified", { CORRUPT: "1" });
  const bin = join(fixture.home, ".local/bin");
  expect(bad.exitCode).toBe(1);
  expect(bad.stderr.toString()).toContain("SHA-256 mismatch");
  expect(existsSync(join(bin, "codex"))).toBe(false);
  const marker = join(fixture.home, ".codex/tmp/arg0-linux/existing");
  writeFileSync(join(fixture.home, "target"), "");
  mkdirSync(dirname(marker), { recursive: true });
  symlinkSync(join(fixture.home, "target"), marker);
  for (const mode of ["--install-verified", "--install-verified", "--check"]) {
    const result = agentClis(mode);
    expect({ code: result.exitCode, error: result.stderr.toString() }).toEqual({ code: 0, error: "" });
    expect(result.stdout.toString()).toContain("Codex fixture");
  }
  expect(existsSync(join(fixture.home, ".codex/packages/standalone/current/bin/codex-code-mode-host"))).toBe(true);
  expect(readlinkSync(marker)).toBe(join(fixture.home, "target"));
  expect(readdirSync(dirname(marker))).toEqual(["existing"]);
  expect(readdirSync(fixture.env.TMPDIR)).toEqual([]);
});

for (const shell of ["/bin/sh", "/bin/dash"]) {
  test(`${shell} executes no byte prefix of the published asset before the closing brace`, () => {
    const fixture = setupFixture();
    const body = readFileSync(join(release, "install.sh"));
    const complete = body.lastIndexOf("}") + 1;
    for (let cut = 0; cut < complete; cut++) {
      const result = Bun.spawnSync([shell], { stdin: body.subarray(0, cut), env: fixture.env });
      if (result.stdout.length || readFileSync(fixture.calls, "utf8")) {
        throw new Error(`setup started when only ${cut} bytes had arrived`);
      }
    }
    for (let cut = complete; cut <= body.length; cut++) {
      const result = Bun.spawnSync([shell], { stdin: body.subarray(0, cut), env: fixture.env });
      expect(result.exitCode).toBe(0);
    }
    expect(existsSync(fixture.dotfiles)).toBe(true);
  }, 60_000);
}
