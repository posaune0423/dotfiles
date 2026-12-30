// Exercise the published, pre-Release README commands without installing anything.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pinnedFile } from "./setup-release";
import pins from "./fixtures/setup-legacy-pins.json";

const readme = pinnedFile("39239c23922fbaae4839bb9e4b2865eea1de9cf4", "README.md").toString();
const readmeUnix = [...readme.matchAll(/^```sh\n([\s\S]*?)^```/mg)].map((match) => match[1]);

describe("published setup commands from before Release assets", () => {
  const work = mkdtempSync(join(tmpdir(), "dotfiles-legacy-setup-test."));
  afterAll(() => rmSync(work, { recursive: true, force: true }));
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

});
