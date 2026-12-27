import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outdated, withHash } from "./start-files";

const read = (path: string) => readFileSync(join(import.meta.dir, "..", path), "utf8");
const old = "0".repeat(64);
const hash = "a".repeat(64);

test("the hashes in the repository are right", () => {
  expect([...outdated(read).keys()]).toEqual([]);
});

test("a hash is replaced on the same line and on the next one, in every place", () => {
  expect(withHash(`x start/unix.sh'; ${old}'\nstart/unix.sh -o f\necho "${old}  f"`, "start/unix.sh", hash)).toBe(
    `x start/unix.sh'; ${hash}'\nstart/unix.sh -o f\necho "${hash}  f"`,
  );
});

test("the hash of another file stays", () => {
  const text = `start/unix.sh ${old}\nstart/windows.ps1 ${old}`;
  expect(withHash(text, "start/unix.sh", hash)).toBe(`start/unix.sh ${hash}\nstart/windows.ps1 ${old}`);
  expect(() => withHash(`start/unix.sh.old ${old}`, "start/unix.sh", hash)).toThrow();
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

  test("without a commit, with a wrong option, or on another system", () => {
    expect(start(["--yes", "--revision"])).toMatchObject({ ...nothing, text: "[fail] --revision needs a commit\n" });
    expect(start(["--yes", "--revision", "main"])).toMatchObject(nothing);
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
    const run = start(["--yes", "--revision", commit]);
    expect(run.code).not.toBe(0);
    expect(run.calls).toStartWith("git clone");
    expect(run.calls).not.toContain("nix");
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
      const scripts = join(env.HOME, "ghq/github.com/posaune0423/dotfiles/scripts");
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
        expect(calls[preflight - 1]).toBe("agent-clis --install");
        expect(preflight).toBeLessThan(build);
      } else {
        expect(preflight).toBe(-1);
        expect(calls).not.toContain("agent-clis --install");
      }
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
