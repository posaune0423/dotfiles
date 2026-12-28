import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinnedFile, sha256, windowsWithHashes } from "./start-files";
import pins from "./start-pins.json";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8");
const hash = "a".repeat(64);
const readme = read("README.md");
const readmeUnix = [...readme.matchAll(/^```sh\n([\s\S]*?)^```/mg)].map((match) => match[1]);

test("each README setup section tells users how to resume with their existing clone", () => {
  for (const summary of ["Mac(Apple Silicon)", "Linux(x86_64・aarch64)", "Windows 11"]) {
    const section = readme.split(`<summary>${summary}</summary>`)[1]?.split("</details>")[0];
    expect(section).toContain("clone内で`--revision`を付けずに`sh start/unix.sh`を実行");
    if (summary === "Windows 11") {
      expect(section).toContain("WSLの`dotfiles`ディストリビューション");
      expect(section).toContain("WSL側のセットアップを再開");
    }
  }
});

test("the Windows script checks the working-tree dependencies", () => {
  const windows = read("start/windows.ps1");
  expect(windowsWithHashes(windows, (file) => sha256(read(file)))).toBe(windows);
});

test("the start command and CI install the same Nix", () => {
  const start = read("start/unix.sh");
  const action = read(".github/actions/install-nix/action.yml");
  const pick = (text: string, pattern: RegExp) => pattern.exec(text)?.[1];
  const version = pick(start, /^NIX_VERSION=(.+)$/m);
  const installer = pick(start, /^NIX_SHA256=(.+)$/m);
  expect(version).toBeString();
  expect(installer).toBeString();
  expect(version).toBe(pick(action, /^\s*NIX_VERSION: (.+)$/m));
  expect(installer).toBe(pick(action, /^\s*INSTALLER_SHA256: (.+)$/m));
});

test("PowerShell 5.1 reads windows.ps1 right: ASCII only", () => {
  expect(/^[\x20-\x7e\n]*$/.test(read("start/windows.ps1"))).toBe(true);
});

// start/unix.sh with stand-ins for every program that changes the machine: each
// one writes its name into `calls`, and nothing is installed or downloaded.
describe("start/unix.sh stops", () => {
  const work = mkdtempSync(join(tmpdir(), "dotfiles-start-test."));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
  const commit = "a".repeat(40);
  const MISSING = "missing";

  const prepare = (stubs: Record<string, string>, path = "/usr/bin:/bin") => {
    const root = mkdtempSync(join(work, "run."));
    const [bin, home] = [join(root, "bin"), join(root, "home")];
    mkdirSync(bin);
    mkdirSync(home);
    const defaults = { uname: '[ "$1" = -s ] && echo Linux || echo x86_64', git: "exit 1", nix: "exit 1", sudo: "exit 1" };
    for (const [name, body] of Object.entries({ ...defaults, xz: "", ...stubs })) {
      if (body === MISSING) continue;
      const log = name === "uname" ? "" : `echo "${name} $*" >> "${root}/calls"\n`;
      writeFileSync(join(bin, name), `#!/bin/sh\n${log}${body}\n`);
      chmodSync(join(bin, name), 0o755);
    }
    writeFileSync(join(root, "calls"), "");
    return {
      env: { PATH: `${bin}:${path}`, HOME: home, USER: "me", TMPDIR: root },
      left: () => ({ calls: readFileSync(join(root, "calls"), "utf8").trim(), home: readdirSync(home) }),
    };
  };
  const command = (args: string[]) => ["/bin/sh", join(import.meta.dir, "../start/unix.sh"), ...args];
  const start = (args: string[], stubs: Record<string, string> = {}, path?: string) => {
    const { env, left } = prepare(stubs, path);
    const run = Bun.spawnSync(command(args), { stdin: "ignore", env });
    return { code: run.exitCode, text: run.stderr.toString(), ...left() };
  };
  // In a terminal, where the script asks. The answer is typed once it does.
  const answer = async (typed: string) => {
    const { env, left } = prepare({});
    let text = "";
    let answered = false;
    const run = Bun.spawn(command(["--revision", commit]), {
      env,
      terminal: {
        data(terminal, data) {
          text += new TextDecoder().decode(data);
          if (answered || !text.includes("Go on?")) return;
          answered = true;
          terminal.write(`${typed}\n`);
        },
      },
    });
    const code = await run.exited;
    run.terminal?.close();
    return { code, answered, ...left() };
  };
  const nothing = { code: 1, calls: "", home: [] };
  const clonePath = (home: string) => join(home, "ghq/github.com/posaune0423/dotfiles");

  for (const [index, system] of ["Darwin", "Linux"].entries()) {
    test(`the ${system} README command runs, repeats, and refuses changed or missing downloads`, async () => {
      const revision = system === "Darwin" ? pins.mac.revision : pins.linux.revision;
      const launcher = readmeUnix[index];
      expect(launcher).toBeString();
      const shaCommand = Bun.which("sha256sum", { PATH: "/usr/bin:/bin:/sbin" }) ?? "/usr/bin/shasum -a 256";
      const { env, left } = prepare({
        uname: `case "$1" in -s) echo ${system} ;; -m) echo ${system === "Darwin" ? "arm64" : "x86_64"} ;; *) echo setup-test ;; esac`,
        "xcode-select": "exit 0",
        git: `case "$1" in
          clone) for clone do :; done; mkdir "$clone/.git" ;;
          --no-optional-locks) echo ${revision} ;;
        esac`,
        nix: "exit 0",
        curl: `while [ "$#" -gt 0 ]; do
          case "$1" in https://*) url=$1 ;; -o) shift; target=$1 ;; esac
          shift
        done
        case "$url" in
          https://raw.githubusercontent.com/posaune0423/dotfiles/${revision}/start/unix.sh)
            case "$SETUP_DOWNLOAD" in
              intact) cp "$TMPDIR/pinned-unix.sh" "$target" ;;
              live) exec /usr/bin/curl -q -fsSL --proto "=https" --proto-redir "=https" "$url" -o "$target" ;;
              tampered) printf '#!/bin/sh\\necho executed >> "$TMPDIR/calls"\\n' > "$target" ;;
              *) exit 22 ;;
            esac ;;
          https://github.com/Homebrew/brew/releases/download/*/Homebrew.pkg) touch "$target" ;;
          *) exit 22 ;;
        esac`,
        // Only the fake Homebrew payload needs a stand-in hash. The README uses the real hashes.
        sha256sum: `case "$1" in
          */Homebrew.pkg.unchecked) printf '%s  %s\\n' '${/^HOMEBREW_SHA256=(.+)$/m.exec(pinnedFile(revision, "start/unix.sh").toString())?.[1]}' "$1" ;;
          *) exec ${shaCommand} "$@" ;;
        esac`,
        pkgutil: 'echo "Developer ID Installer: Homebrew (927JGANW46)"',
        sudo: "exit 0",
      });
      writeFileSync(join(env.TMPDIR, "pinned-unix.sh"), pinnedFile(revision, "start/unix.sh"));
      const run = async (mode: string) => {
        let output = "";
        let answered = false;
        const launched = Bun.spawn(["/bin/sh", "-c", launcher], {
          env: { ...env, SETUP_DOWNLOAD: mode },
          terminal: {
            data(terminal, data) {
              output += new TextDecoder().decode(data);
              if (answered || !output.includes("Go on?")) return;
              answered = true;
              terminal.write("y\n");
            },
          },
        });
        const code = await launched.exited;
        launched.terminal?.close();
        expect(readdirSync(env.TMPDIR).filter((name) => name.startsWith("dotfiles-setup."))).toEqual([]);
        return { code, answered, output };
      };
      for (const mode of ["tampered", "unavailable"]) {
        expect(await run(mode)).toMatchObject({ code: mode === "tampered" ? 1 : 22, answered: false });
        expect(left().home).toEqual([]);
        expect(left().calls.split("\n").every((line) => /^(curl|sha256sum) /.test(line))).toBe(true);
      }
      const success = process.env.DOTFILES_TEST_LIVE_DOWNLOAD === "1" ? "live" : "intact";
      expect(await run(success)).toMatchObject({ code: 0, answered: true, output: expect.stringContaining("[ok] done.") });
      const workingCopy = join(clonePath(env.HOME), "local-edit");
      writeFileSync(workingCopy, "uncommitted");
      expect(await run(success)).toMatchObject({ code: 0, answered: true });
      expect(readFileSync(workingCopy, "utf8")).toBe("uncommitted");
      const calls = left().calls.split("\n");
      expect(calls.filter((line) => line.startsWith("git clone "))).toHaveLength(1);
      expect(calls.filter((line) => line.startsWith("nix run .#apply"))).toHaveLength(2);
    }, 15000);
  }

  test("without a commit, with a wrong option, or on another system", () => {
    expect(start(["--yes", "--revision"])).toMatchObject({ ...nothing, text: "[fail] --revision needs a commit\n" });
    expect(start(["--revision", "main"])).toMatchObject({
      ...nothing,
      text: "[fail] no commit to install; name one with --revision <40 digits>\n",
    });
    expect(start(["--force"])).toMatchObject({ ...nothing, text: "[fail] unknown option: --force\n" });
    expect(start(["--yes", "--revision", commit], { uname: "echo Plan9" })).toMatchObject(nothing);
  });

  test("without a yes", () => {
    const run = start(["--revision", commit]);
    expect(run).toMatchObject(nothing);
    expect(run.text).toContain("no terminal to ask");
  });

  test("when the answer is not yes", async () => {
    for (const typed of ["n", "", "no"]) expect(await answer(typed)).toEqual({ ...nothing, answered: true });
    // The same terminal with a yes goes on, so it is the answer that stops it.
    expect((await answer("y")).calls).toStartWith("git clone");
  });

  test("when a package cannot be installed, before anything else", () => {
    // Only the programs that the script needs, so that xz is missing on every system.
    const few = mkdtempSync(join(work, "few."));
    for (const name of ["echo", "id", "grep", "xargs", "mktemp", "date", "rm", "mkdir", "dirname"]) {
      symlinkSync(Bun.which(name, { PATH: "/usr/bin:/bin" }) ?? "", join(few, name));
    }
    const run = start(["--yes", "--revision", commit], { "apt-get": "", curl: "exit 1", xz: MISSING }, few);
    expect(run.code).not.toBe(0);
    expect(run).toMatchObject({ calls: "sudo apt-get update -qq", home: [] });
  });

  test("when the clone fails, before it builds", () => {
    const { env, left } = prepare({ git: 'for last do :; done; touch "$last/sentinel"; exit 1' });
    const run = Bun.spawnSync(command(["--yes", "--revision", commit]), { stdin: "ignore", env });
    expect(run.exitCode).not.toBe(0);
    expect(left().calls).toStartWith("git clone");
    expect(left().calls).not.toContain("nix");
    expect(readdirSync(join(clonePath(env.HOME), ".."))).toEqual([]);
  });

  test("validates explicit revisions before changing an existing clone", () => {
    const { env, left } = prepare({ git: `echo "${commit}"`, nix: "exit 0" });
    const clone = clonePath(env.HOME);
    mkdirSync(join(clone, ".git"), { recursive: true });
    for (const revision of ["", "main", "b".repeat(40)]) {
      const run = Bun.spawnSync(command(["--yes", "--revision", revision]), { stdin: "ignore", env });
      expect(run.exitCode).toBe(1);
      expect(run.stderr.toString()).toContain(revision.length === 40 ? "the clone" : "no commit to install");
      expect(left().calls).not.toContain("nix");
      expect(readdirSync(clone)).toEqual([".git"]);
    }
    for (const args of [["--yes", "--revision", commit], ["--yes"]]) {
      expect(Bun.spawnSync(command(args), { stdin: "ignore", env }).exitCode).toBe(0);
    }
    expect(left().calls.match(/nix run \.#build/g)).toHaveLength(2);
    expect(left().calls).not.toContain("git clone");
  });

  test("cleans up on termination and never reaches apply", () => {
    for (const signal of ["HUP", "INT", "TERM"]) {
      const { env, left } = prepare({ nix: `[ "$2" != .#build ] || kill -${signal} "$PPID"` });
      mkdirSync(clonePath(env.HOME), { recursive: true });
      const run = Bun.spawnSync(command(["--yes"]), { stdin: "ignore", env });
      expect(run.exitCode).not.toBe(0);
      expect(left().calls).toBe("nix run .#build");
      expect(readdirSync(env.TMPDIR).some((name) => name.startsWith("dotfiles-start."))).toBe(false);
    }
  });

  test("runs the official CLI preflight before the Mac build and keeps it out of Linux", () => {
    const homebrewHash = /^HOMEBREW_SHA256=(.+)$/m.exec(read("start/unix.sh"))?.[1];
    for (const system of ["Darwin", "Linux"]) {
      const { env, left } = prepare({
        uname: `[ "$1" = -s ] && echo ${system} || echo ${system === "Darwin" ? "arm64" : "aarch64"}`,
        "xcode-select": "exit 0",
        curl: 'for last do :; done; touch "$last"',
        sha256sum: `echo "${homebrewHash}  $1"`,
        pkgutil: 'echo "Developer ID Installer: Homebrew (927JGANW46)"',
        sudo: "exit 0",
        nix: "exit 0",
      });
      const scripts = join(clonePath(env.HOME), "scripts");
      mkdirSync(scripts, { recursive: true });
      writeFileSync(join(scripts, "agent-clis.sh"), 'echo "agent-clis $*" >> "$TMPDIR/calls"\n');
      const run = Bun.spawnSync(command(["--yes"]), { stdin: "ignore", env });
      expect(run.exitCode).toBe(0);
      const calls = left().calls.split("\n");
      const build = calls.indexOf("nix run .#build");
      expect(build).toBeGreaterThanOrEqual(0);
      const preflight = calls.indexOf("agent-clis --check");
      if (system === "Darwin") {
        expect(preflight).toBeGreaterThan(0);
        expect(calls[preflight - 1]).toBe("agent-clis --install-verified");
        expect(preflight).toBeLessThan(build);
      } else {
        expect(preflight).toBe(-1);
      }
      expect(calls).not.toContain("agent-clis --install");
    }
  });

  test("when a download has another hash", () => {
    const download = /^download\(\) \{\n[\s\S]*?^\}$/m.exec(read("start/unix.sh"))?.[0] ?? "";
    expect(download).toContain("hash");
    const target = join(work, "installer");
    const script = `fail() { echo "$*"; exit 1; }\nhas() { command -v "$1" > /dev/null 2>&1; }
curl() { while [ "$1" != -o ]; do shift; done; echo changed > "$2"; }
${download}\ndownload https://example.invalid/x ${hash} "${target}"\necho reached`;
    const run = Bun.spawnSync(["sh", "-euc", script]);
    expect(run.exitCode).toBe(1);
    expect(run.stdout.toString()).toMatch(/has the hash .* not a+\n$/);
    expect(readdirSync(work)).not.toContain("installer");
  });
});

test("Mac bootstrap verifies both vendor installers before execution and keeps existing CLIs", () => {
  const root = mkdtempSync(join(tmpdir(), "agent-clis-test."));
  try {
    const bin = join(root, "bin");
    mkdirSync(bin);
    const claude = [".local/share/claude/versions", "claude"];
    const codex = [".codex/packages/standalone/releases", "codex"];
    const payload = ([directory, name]: string[]) => `#!/bin/sh
set -eu
echo "${name} $*" >> "$TMPDIR/calls"
mkdir -p "$HOME/${directory}" "$HOME/.local/bin"
printf '#!/bin/sh\\nexit 0\\n' > "$HOME/${directory}/test"
chmod +x "$HOME/${directory}/test"
ln -s "$HOME/${directory}/test" "$HOME/.local/bin/${name}"
`;
    const helper = join(root, "agent-clis.sh");
    writeFileSync(
      helper,
      read("scripts/agent-clis.sh")
        .replace(/^CLAUDE_BOOTSTRAP_SHA256=.*$/m, `CLAUDE_BOOTSTRAP_SHA256=${sha256(payload(claude))}`)
        .replace(/^CODEX_BOOTSTRAP_SHA256=.*$/m, `CODEX_BOOTSTRAP_SHA256=${sha256(payload(codex))}`),
    );
    const curl = join(bin, "curl");
    writeFileSync(curl, `#!/bin/sh
for arg do
  case "$arg" in
    https://downloads.claude.ai/*) selected=claude ;;
    https://raw.githubusercontent.com/openai/codex/*) selected=codex ;;
  esac
done
cp "$TMPDIR/$selected" "$arg"
`);
    chmodSync(curl, 0o755);
    for (const bad of ["claude", "codex", undefined]) {
      const home = mkdtempSync(join(root, "home."));
      const calls = join(root, "calls");
      writeFileSync(calls, "");
      for (const tool of [claude, codex]) {
        const name = tool[1] ?? "";
        writeFileSync(join(root, name), bad === name ? '#!/bin/sh\necho unverified >> "$TMPDIR/calls"\n' : payload(tool));
      }
      const install = () =>
        Bun.spawnSync(["/bin/sh", helper, "--install-verified"], {
          env: { HOME: home, TMPDIR: root, PATH: `${bin}:/usr/bin:/bin` },
          stdin: "ignore",
        });
      const run = install();
      const ran = readFileSync(calls, "utf8");
      if (bad) {
        expect(run.exitCode).toBe(1);
        expect(run.stderr.toString()).toContain(`unverified ${bad} installer`);
        expect(ran).not.toContain("unverified");
        expect(ran).not.toContain(`${bad} `);
      } else {
        expect(run.exitCode).toBe(0);
        expect(ran).toMatch(/^claude install [\d.]+\ncodex \n$/);
        expect(install().exitCode).toBe(0);
        expect(readFileSync(calls, "utf8")).toBe(ran);
      }
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
