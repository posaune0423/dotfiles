// Who gets 1Password (docs/secrets.md): the shell that a person types in, and nothing
// else. Everything here is a stand-in: the terminal app, 1Password's agent, the key,
// and the server. Nothing reaches the real 1Password, ~/.ssh, or the network.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const repo = join(import.meta.dir, "..");
// Short, because the path of a socket may have about 100 characters.
const work = realpathSync(mkdtempSync("/tmp/op."));
const home = join(work, "h");
const project = join(work, "project");
const other = join(work, "other");
const bin = join(work, "bin");
const parts = join(home, ".config/git/1password");
const settings = join(home, ".config/dotfiles-private/1password.gitconfig");
const SECONDS = 20_000;
setDefaultTimeout(3 * SECONDS);

const env: Record<string, string> = {
  HOME: home,
  PATH: `${bin}:${process.env.PATH}`,
  TERM: "xterm-256color",
  LC_ALL: "C",
  USER: "me",
  ZDOTDIR: home,
  PS1: "test> ",
  XDG_CONFIG_HOME: join(home, ".config"),
  XDG_DATA_HOME: join(home, ".local/share"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_EDITOR: "true",
  fish_features: "no-query-term",
};
const run = (command: string[], cwd = project, extra: Record<string, string> = {}) => {
  const result = Bun.spawnSync(command, { cwd, env: { ...env, ...extra }, stdin: "ignore", timeout: SECONDS });
  return { code: result.exitCode, text: result.stdout.toString() + result.stderr.toString() };
};
const must = (command: string[], cwd = project) => {
  const result = run(command, cwd);
  if (result.code !== 0) throw new Error(`${command.join(" ")}: ${result.text}`);
  return result.text.trim();
};
const script = (path: string, text: string) => {
  writeFileSync(path, text);
  chmodSync(path, 0o755);
};
const head = (folder = project) => must(["git", "rev-parse", "HEAD"], folder);
const pushed = (folder = project) => must(["git", "ls-remote", `${folder}.git`, "refs/heads/main"]).split("\t")[0];
const signed = (folder = project, commit = "HEAD") =>
  must(["git", "cat-file", "commit", commit], folder).includes("BEGIN SSH SIGNATURE");
const sshLog = () => readFileSync(join(work, "ssh.log"), "utf8").trim().split("\n").filter(Boolean);

// --- 1Password's agent, which counts everyone who comes near it --------------------
type Behavior = "works" | "never answers" | "refuses" | "is locked" | "is missing";
let contacts = 0;
let stop = () => {};
let socket = "";
let realAgent = "";
let signer: Bun.Subprocess | undefined;
const be = (behavior: Behavior) => {
  stop();
  rmSync(socket, { force: true });
  contacts = 0;
  stop = () => {};
  if (behavior === "is missing") return;
  const publicKey = Buffer.from(readFileSync(join(work, "key.pub"), "utf8").split(" ")[1], "base64");
  const text = (value: Buffer) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(value.length);
    return Buffer.concat([length, value]);
  };
  const reply = (type: number, ...rest: Buffer[]) => text(Buffer.concat([Buffer.from([type]), ...rest]));
  const count = (n: number) => Buffer.from([0, 0, 0, n]);
  const server = Bun.listen<{ upstream?: Awaited<ReturnType<typeof Bun.connect>> }>({
    unix: socket,
    socket: {
      async open(client) {
        contacts += 1;
        client.data = {};
      },
      async data(client, data) {
        if (behavior === "never answers") return;
        if (behavior === "works") {
          // Handed on to a real ssh-agent, which can sign.
          client.data.upstream ??= await Bun.connect({ unix: realAgent, socket: { data: (_, answer) => void client.write(answer) } });
          client.data.upstream.write(data);
          return;
        }
        // 11 asks for the keys, 13 for a signature.
        const keys = behavior === "refuses" ? [count(1), text(publicKey), text(Buffer.from("test"))] : [count(0)];
        client.write(data[4] === 11 ? reply(12, ...keys) : reply(5));
      },
      close(client) {
        client.data?.upstream?.end();
      },
    },
  });
  stop = () => server.stop(true);
};

// --- a terminal app, or something else that starts a shell in a terminal -------------
const app = (name: string, shell: string[], cwd = project) => {
  const child = Bun.spawn([join(bin, name), "run", join(work, "app.ts"), ...shell], {
    cwd,
    env,
    stdin: "pipe",
    stdout: "pipe",
    stderr: "inherit",
  });
  let text = "";
  void (async () => {
    for await (const chunk of child.stdout) text += new TextDecoder().decode(chunk);
  })();
  const until = async (wanted: string | RegExp, from = 0) => {
    const end = Date.now() + SECONDS;
    for (;;) {
      const now = text.slice(from);
      if (typeof wanted === "string" ? now.includes(wanted) : wanted.test(now)) return now;
      if (Date.now() > end) throw new Error(`no ${wanted} in: ${now}`);
      await Bun.sleep(20);
    }
  };
  let line = 0;
  const type = (keys: string) => {
    child.stdin.write(keys);
    child.stdin.flush();
  };
  return {
    until,
    type,
    /** Types a line and waits until the shell has run it. */
    async line(command: string) {
      const from = text.length;
      line += 1;
      // The echo of what was typed has the quotes, so only the result matches.
      const status = shell[0].endsWith("fish") ? "$status" : "$?";
      type(`${command}; echo "do""ne"-${line}-${status}-\r`);
      const seen = await until(new RegExp(`done-${line}-(\\d+)-`), from);
      return { code: Number(new RegExp(`done-${line}-(\\d+)-`).exec(seen)?.[1]), text: seen };
    },
    async [Symbol.asyncDispose]() {
      child.kill();
      await child.exited;
    },
  };
};
const shells = (["fish", "zsh"] as const).map((name) => [name, Bun.which(name) ?? name] as const);

const turnOn = () => writeFileSync(settings, `[user]\n\tsigningKey = key::${readFileSync(join(work, "key.pub"), "utf8").trim()}\n`);

beforeAll(() => {
  for (const folder of [bin, parts, dirname(settings), join(home, ".config/fish/conf.d"), join(home, ".config/zsh")]) {
    mkdirSync(folder, { recursive: true });
  }
  rmSync(parts, { recursive: true });
  for (const path of [".gitconfig", ".commit_template", ".config/git/1password", ".config/fish/conf.d/97_1password.fish"]) {
    symlinkSync(join(repo, path), join(home, path));
  }
  symlinkSync(join(repo, ".config/zsh/1password.zsh"), join(home, ".config/zsh/1password.zsh"));
  // Ubuntu's system zshrc can prompt about completion directories before the
  // PTY receives a shell prompt. Keep the fixture's own startup files enabled.
  writeFileSync(join(home, ".zshenv"), "unsetopt GLOBAL_RCS\n");
  writeFileSync(join(home, ".zshrc"), "unsetopt zle\nPROMPT='test> '\nsource ~/.config/zsh/1password.zsh\n");
  for (const name of ["ghostty", "orca-terminal-host"]) symlinkSync(process.execPath, join(bin, name));
  writeFileSync(
    join(work, "app.ts"),
    `const shell = Bun.spawn(process.argv.slice(2), {
  terminal: { cols: 200, rows: 50, data: (_, data) => void process.stdout.write(data) },
});
process.on("SIGTERM", () => { shell.kill(9); process.exit(); });
for await (const chunk of process.stdin) shell.terminal?.write(chunk);
`,
  );
  // The server: runs what Git asks for on this machine. Like the real ssh it asks the
  // agent first, and it writes down which agent it was given.
  script(
    join(bin, "ssh"),
    `#!/bin/sh
[ "\${1:-}" != -G ] || exit 0
echo "\${SSH_AUTH_SOCK:-plain} $*" >> "${work}/ssh.log"
[ -z "\${SSH_AUTH_SOCK:-}" ] || ssh-add -l > /dev/null 2>&1
for last; do :; done
exec sh -c "$last"
`,
  );
  // A login shell on a Mac moves the folders of the system to the front of PATH. The real
  // ssh would read the real ~/.ssh, so nothing starts before every shell finds this one.
  writeFileSync(join(home, ".bash_profile"), `PATH="${bin}:$PATH"\n`);
  writeFileSync(join(home, ".zprofile"), `PATH="${bin}:$PATH"\n`);
  writeFileSync(join(home, ".config/fish/conf.d/00_test.fish"), `set -gx PATH "${bin}" $PATH\nfunction fish_prompt; printf 'test> '; end\n`);
  for (const shell of ["sh", "bash", "zsh", "fish"]) {
    for (const flags of shell === "sh" ? ["-c"] : ["-c", "-lc", "-ic"]) {
      const found = must([shell, flags, "env which ssh"], work);
      if (!found.split("\n").includes(join(bin, "ssh"))) throw new Error(`${shell} ${flags} finds ${found}`);
    }
  }
  must(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", join(work, "key")], work);
  writeFileSync(join(work, "signers"), `test@example.com ${readFileSync(join(work, "key.pub"), "utf8")}`);
  socket = must(["sh", join(parts, "agent-ready.sh"), "socket"], work);
  mkdirSync(dirname(socket), { recursive: true });
  realAgent = join(work, "real.sock");
  signer = Bun.spawn(["ssh-agent", "-D", "-a", realAgent], { stdout: "ignore", stderr: "ignore" });
  for (let i = 0; i < 100 && run(["ssh-add", "-l"], work, { SSH_AUTH_SOCK: realAgent }).code === 2; i++) Bun.sleepSync(20);
  const added = run(["ssh-add", "-q", join(work, "key")], work, { SSH_AUTH_SOCK: realAgent });
  if (added.code !== 0) throw new Error(added.text);
  for (const folder of [project, other]) {
    must(["git", "init", "-q", "--bare", `${folder}.git`], work);
    must(["git", "init", "-q", folder], work);
    must(["git", "config", "user.email", "test@example.com"], folder);
    must(["git", "config", "gpg.ssh.allowedSignersFile", join(work, "signers")], folder);
    must(["git", "remote", "add", "origin", `git@example.invalid:${folder}.git`], folder);
    must(["git", "commit", "-q", "--allow-empty", "-m", "first"], folder);
    must(["git", "push", "-q", "-u", "origin", "main"], folder);
  }
  // What a bot does. It says how it went in a file, because a hook has no other way.
  script(
    join(work, "bot.sh"),
    `#!/bin/sh
cd "$1" || exit 1
unset $(git rev-parse --local-env-vars | grep -v GIT_CONFIG)
git commit -q --allow-empty -m bot && git fetch -q && git push -q && echo fine > "${work}/bot.log"
`,
  );
  writeFileSync(join(work, "ssh.log"), "");
  turnOn();
});
afterAll(() => {
  stop();
  signer?.kill();
  rmSync(work, { recursive: true, force: true });
});

const start = () => {
  writeFileSync(join(work, "ssh.log"), "");
  rmSync(join(work, "bot.log"), { force: true });
};
/** The bot committed and pushed in the normal time, and nobody asked 1Password. */
const botWasFine = (began: number, folder: string, before: string) => {
  expect(readFileSync(join(work, "bot.log"), "utf8")).toBe("fine\n");
  expect(head(folder)).not.toBe(before);
  expect(pushed(folder)).toBe(head(folder));
  expect(signed(folder)).toBe(false);
  expect(sshLog().filter((line) => !line.startsWith("plain "))).toEqual([]);
  expect(Date.now() - began).toBeLessThan(5000);
};

describe.each(["never answers", "refuses", "is locked", "is missing", "works"] as const)("1Password %s", (behavior) => {
  const bot = join(work, "bot.sh");
  const background: [string, string[]][] = [
    ["a non-interactive shell", ["sh", "-c", `"${bot}" "${project}"`]],
    ["bash -lc", ["bash", "-lc", `"${bot}" "${project}"`]],
    ["zsh -lc", ["zsh", "-lc", `git commit -q --allow-empty -m bot && git push -q && echo fine > "${work}/bot.log"`]],
    ["an interactive shell without a terminal", ["fish", "-ic", `git commit -q --allow-empty -m bot; and git push -q; and echo fine > "${work}/bot.log"`]],
  ];
  test.each(background)("does not matter to %s", (_, command) => {
    be(behavior);
    start();
    const [began, before] = [Date.now(), head()];
    expect(run(command)).toMatchObject({ code: 0 });
    botWasFine(began, project, before);
    expect(contacts).toBe(0);
  });

  test("does not matter to a hook of a background commit", () => {
    be(behavior);
    start();
    script(join(project, ".git/hooks/pre-commit"), `#!/bin/sh\nexec "${bot}" "${other}"\n`);
    const [began, before] = [Date.now(), head(other)];
    try {
      expect(run(["sh", "-c", "git commit -q --allow-empty -m test"])).toMatchObject({ code: 0 });
    } finally {
      rmSync(join(project, ".git/hooks/pre-commit"));
    }
    botWasFine(began, other, before);
    expect(contacts).toBe(0);
  });

  test("does not matter to a hook of an opted-in commit", async () => {
    be(behavior);
    start();
    await using terminal = app("ghostty", [shells[0][1]]);
    script(join(project, ".git/hooks/pre-commit"), `#!/bin/sh\n"${bot}" "${other}"\ncp "${work}/ssh.log" "${work}/hook.log"\nexit 1\n`);
    const [began, before] = [Date.now(), head(other)];
    try {
      expect(await terminal.line("use-1password git commit --allow-empty -m test")).toMatchObject({ code: 1 });
    } finally {
      rmSync(join(project, ".git/hooks/pre-commit"));
    }
    botWasFine(began, other, before);
    expect(contacts).toBe(0);
  });

  test("preserves the SSH command and plink port of a hook that execs Git during an opted-in push", async () => {
    be(behavior);
    start();
    must(["git", "commit", "-q", "--allow-empty", "-m", "from-hook"], other);
    must(["git", "config", "core.sshCommand", `'${bin}/ssh' plink`], other);
    must(["git", "config", "ssh.variant", "plink"], other);
    must(["git", "remote", "set-url", "origin", `ssh://git@example.invalid:2222${other}.git`], other);
    const hook = join(project, ".git/hooks/pre-push");
    script(hook, `#!/bin/sh
unset $(git rev-parse --local-env-vars | grep -v GIT_CONFIG)
exec git -C "${other}" push -q
`);
    try {
      await using terminal = app("ghostty", [shells[1][1]]);
      // A local transport lets the opted-in command run its hook without
      // contacting either SSH agent itself.
      expect(await terminal.line(`use-1password git push '${project}.git' main`)).toMatchObject({ code: 0 });
      expect(pushed(other)).toBe(head(other));
      expect(sshLog()[0]).toStartWith("plain plink -P 2222 ");
      expect(contacts).toBe(0);
    } finally {
      rmSync(hook);
      must(["git", "config", "--unset", "core.sshCommand"], other);
      must(["git", "config", "--unset", "ssh.variant"], other);
      must(["git", "remote", "set-url", "origin", `git@example.invalid:${other}.git`], other);
    }
  });

  test.each(shells)("does not matter to an agent started in the owner's %s", async (name, shell) => {
    be(behavior);
    start();
    const work_ = `git commit -q --allow-empty -m bot && git push -q && echo fine > '${work}/bot.log'`;
    const functions = `source '${join(home, name === "fish" ? ".config/fish/conf.d/97_1password.fish" : ".config/zsh/1password.zsh")}'`;
    // As Claude Code and Codex do: a shell for each command, with the functions of the
    // owner's shell. An interactive one in the same terminal is the hardest to tell.
    for (const flags of ["-c", "-lc", "-ic"]) {
      script(join(bin, "agent"), `#!/bin/sh\n"${shell}" ${flags} "${functions}; ${work_}"\nexit $?\n`);
      rmSync(join(work, "bot.log"), { force: true });
      await using terminal = app("ghostty", [shell]);
      const [began, before] = [Date.now(), head()];
      expect(await terminal.line("agent")).toMatchObject({ code: 0 });
      botWasFine(began, project, before);
    }
    expect(contacts).toBe(0);
  });

  test.each(shells)("does not matter to a command that a terminal app starts in %s", async (_, shell) => {
    be(behavior);
    start();
    const [began, before] = [Date.now(), head()];
    const bot_ = `git commit -q --allow-empty -m bot && git push -q && echo fine > '${work}/bot.log'; echo ended`;
    await using terminal = app("ghostty", [shell, "-ic", bot_]);
    await terminal.until("ended");
    botWasFine(began, project, before);
    expect(contacts).toBe(0);
  });

  test("does not matter to a terminal inside Orca, where agents type too", async () => {
    be(behavior);
    start();
    await using terminal = app("orca-terminal-host", [shells[0][1]]);
    const [began, before] = [Date.now(), head()];
    expect(await terminal.line(`git commit -q --allow-empty -m bot; and git push -q; and echo fine > '${work}/bot.log'`)).toMatchObject({ code: 0 });
    botWasFine(began, project, before);
    expect(contacts).toBe(0);
  });

  test("keeps plain Git when automation enters commands into an ordinary terminal", async () => {
    be(behavior);
    start();
    await using terminal = app("ghostty", [shells[1][1]]);
    const [began, before] = [Date.now(), head()];
    expect(await terminal.line(`git commit -q --allow-empty -m bot && git push -q && echo fine > '${work}/bot.log'`)).toMatchObject({ code: 0 });
    botWasFine(began, project, before);
    expect(contacts).toBe(0);
  });
});

test("an opt-in invocation without a terminal follows the existing Git and SSH routes", () => {
  be("never answers");
  start();
  const wrapper = join(parts, "by-hand.sh");
  const before = head();
  expect(run([wrapper, "git", "commit", "-q", "--allow-empty", "-m", "unattended"])).toMatchObject({ code: 0 });
  expect(run([wrapper, "git", "push", "-q"])).toMatchObject({ code: 0 });
  expect(head()).not.toBe(before);
  expect(pushed()).toBe(head());
  expect(signed()).toBe(false);
  expect(sshLog()[0]).toStartWith("plain ");
  expect(contacts).toBe(0);
});

test("a hook can sign with its own SSH signer during an opted-in commit", async () => {
  be("never answers");
  const signerLog = join(work, "signer.log");
  const localSigner = join(bin, "local-signer");
  script(localSigner, `#!/bin/sh\necho used > "${signerLog}"\nexec ssh-keygen "$@"\n`);
  must(["git", "config", "gpg.format", "ssh"], other);
  must(["git", "config", "gpg.ssh.program", localSigner], other);
  const hook = join(project, ".git/hooks/pre-commit");
  script(hook, `#!/bin/sh
unset $(git rev-parse --local-env-vars | grep -v GIT_CONFIG)
exec git -C "${other}" -c user.signingKey="${work}/key" commit -q -S --allow-empty -m from-hook
`);
  try {
    await using terminal = app("ghostty", [shells[1][1]]);
    expect(await terminal.line("use-1password git commit --no-gpg-sign --allow-empty -m manual")).toMatchObject({ code: 0 });
    expect(signed(other)).toBe(true);
    expect(readFileSync(signerLog, "utf8")).toBe("used\n");
    expect(contacts).toBe(0);
  } finally {
    rmSync(hook);
    must(["git", "config", "--unset", "gpg.ssh.program"], other);
    must(["git", "config", "--unset", "gpg.format"], other);
  }
});

test("uses the 1Password signing key even when automatic signing is configured", async () => {
  be("works");
  const before = head();
  await using terminal = app("ghostty", [shells[1][1]]);
  const config = "-c commit.gpgSign=true -c user.signingKey=OLD-KEY -c gpg.program=false";
  expect(await terminal.line(`use-1password git ${config} commit --allow-empty -m selected-key`)).toMatchObject({ code: 0 });
  expect(head()).not.toBe(before);
  expect(signed()).toBe(true);
  must(["git", "verify-commit", "HEAD"]);
  be("never answers");
  expect(await terminal.line(`use-1password git ${config} commit --no-gpg-sign --allow-empty -m unsigned`)).toMatchObject({ code: 0 });
  expect(signed()).toBe(false);
  expect(contacts).toBe(0);
});

test("a hook keeps its OpenPGP format and signing key during an opted-in commit", async () => {
  be("works");
  const signerLog = join(work, "openpgp.log");
  const localSigner = join(bin, "local-openpgp");
  script(localSigner, `#!/bin/sh
echo "$*" > "${signerLog}"
cat > /dev/null
echo '[GNUPG:] SIG_CREATED D 1 10 00 0 TEST' >&2
echo '-----BEGIN PGP SIGNATURE-----'
echo 'test'
echo '-----END PGP SIGNATURE-----'
`);
  const hooks = join(project, ".git/hook fixtures");
  mkdirSync(hooks);
  script(join(hooks, "pre-commit"), `#!/bin/sh
unset $(git rev-parse --local-env-vars | grep -v GIT_CONFIG)
exec git -C "${other}" -c core.hooksPath=/dev/null -c gpg.program="${localSigner}" -c user.signingKey=HOOK-KEY commit -q -S --allow-empty -m from-hook
`);
  // Set OpenPGP in the hook repository, so the outer command's Git configuration
  // would win if it were inherited.
  must(["git", "config", "gpg.format", "openpgp"], other);
  try {
    await using terminal = app("ghostty", [shells[1][1]]);
    expect(await terminal.line("use-1password git -c core.hooksPath='.git/hook fixtures' commit --allow-empty -m outer")).toMatchObject({ code: 0 });
    expect(readFileSync(signerLog, "utf8")).toContain("HOOK-KEY");
    expect(must(["git", "cat-file", "commit", "HEAD"], other)).toContain("BEGIN PGP SIGNATURE");
    must(["git", "verify-commit", "HEAD"]);
  } finally {
    rmSync(hooks, { recursive: true });
    must(["git", "config", "--unset", "gpg.format"], other);
  }
});

test("passes input and caller settings to a reference-transaction hook", async () => {
  be("works");
  const received = join(work, "ref-transaction.log");
  const hook = join(project, ".git/hooks/reference-transaction");
  script(hook, `#!/bin/sh
[ "$1" = committed ] || exit 0
git config --get dotfiles.fixture >> "${received}"
cat >> "${received}"
`);
  try {
    await using terminal = app("ghostty", [shells[1][1]]);
    const result = await terminal.line("use-1password git -c dotfiles.fixture=kept commit --allow-empty -m with-ref-hook");
    expect(result).toMatchObject({ code: 0 });
    const input = readFileSync(received, "utf8");
    expect(input).toStartWith("kept\n");
    expect(input).toContain(` ${head()} refs/heads/main`);
    must(["git", "verify-commit", "HEAD"]);
  } finally {
    rmSync(hook);
  }
});

test("stops before changing HEAD if a configured hook could bypass isolation", async () => {
  be("never answers");
  const before = head();
  await using terminal = app("ghostty", [shells[1][1]]);
  const result = await terminal.line("use-1password git -c hook.example.event=pre-commit -c hook.example.command=false commit --allow-empty -m stopped");
  expect(result.code).toBe(2);
  expect(result.text).toContain("configured Git hook commands");
  expect(head()).toBe(before);
  expect(contacts).toBe(0);
});

const conflictSeries = (name: string) => {
  const folder = join(work, name);
  must(["git", "init", "-q", "-b", "main", folder], work);
  must(["git", "config", "user.email", "test@example.com"], folder);
  must(["git", "config", "gpg.program", join(work, "unused-openpgp-signer")], folder);
  must(["git", "config", "gpg.ssh.allowedSignersFile", join(work, "signers")], folder);
  const commitFile = (file: string, contents: string) => {
    writeFileSync(join(folder, file), `${contents}\n`);
    must(["git", "add", file], folder);
    must(["git", "commit", "-q", "-m", contents], folder);
  };
  commitFile("shared", "base");
  must(["git", "switch", "-q", "-c", "topic"], folder);
  commitFile("shared", "topic");
  commitFile("next", "second");
  must(["git", "switch", "-q", "main"], folder);
  commitFile("shared", "main");
  return folder;
};

test.each(["--no-rebase", "--rebase"])("stops opted-in pull %s before fetch or signing", async (args) => {
  be("never answers");
  start();
  const before = head();
  await using terminal = app("ghostty", [shells[1][1]]);
  const result = await terminal.line(`use-1password git pull ${args}`);
  expect(result.code).not.toBe(0);
  expect(result.text).toContain("use-1password git fetch");
  expect(head()).toBe(before);
  expect(sshLog()).toEqual([]);
  expect(contacts).toBe(0);
});

test.each(["--apply", "--whitespace=fix", "-C1", "config"])("stops opted-in apply rebase (%s) before changing HEAD", async (mode) => {
  be("never answers");
  const folder = conflictSeries(`apply-${mode.replace(/[^a-z0-9]/gi, "")}`);
  const before = head(folder);
  await using terminal = app("ghostty", [shells[1][1]], folder);
  const command = mode === "config" ? "-c rebase.backend=apply rebase" : `rebase ${mode}`;
  const result = await terminal.line(`use-1password git ${command} main topic`);
  expect(result.code).not.toBe(0);
  expect(result.text).toContain("merge backend");
  expect(head(folder)).toBe(before);
  expect(must(["git", "branch", "--show-current"], folder)).toBe("main");
  expect(contacts).toBe(0);
});

test.each(["continue", "skip", "abort", "quit"] as const)("git am --%s handles an in-progress patch series", async (mode) => {
  be("works");
  const folder = conflictSeries(`am-${mode}`);
  const before = head(folder);
  const patch = join(folder, "series.patch");
  writeFileSync(patch, must(["git", "format-patch", "--stdout", "main..topic"], folder) + "\n");
  await using terminal = app("ghostty", [shells[1][1]], folder);
  const attempt = await terminal.line(`use-1password git am --3way '${patch}'`);
  expect(attempt.code).not.toBe(0);
  expect(attempt.text).toContain("Patch failed at 0001");
  if (mode === "continue") {
    writeFileSync(join(folder, "shared"), "resolved\n");
    must(["git", "add", "shared"], folder);
  }
  const args = mode === "skip" ? "--quiet --skip" : `--${mode}`;
  const result = await terminal.line(`GIT_TRACE=1 use-1password git am ${args}`);
  expect(result).toMatchObject({ code: 0 });
  expect(result.text).toMatch(new RegExp(`built-in: git am ${args}\\r?$`, "m"));
  expect(run(["git", "am", "--show-current-patch"], folder).code).not.toBe(0);
  if (mode === "continue" || mode === "skip") {
    expect(readFileSync(join(folder, "next"), "utf8")).toBe("second\n");
    expect(head(folder)).not.toBe(before);
  } else {
    expect(head(folder)).toBe(before);
  }
});

test("stops an apply-backend rebase already in progress, leaving plain abort available", async () => {
  be("never answers");
  const folder = conflictSeries("apply-in-progress");
  expect(run(["git", "rebase", "--apply", "main", "topic"], folder).text).toContain("Patch failed");
  const before = head(folder);
  const original = must(["git", "rev-parse", "topic"], folder);
  await using terminal = app("ghostty", [shells[1][1]], folder);
  const result = await terminal.line(`use-1password git -C '${folder}' rebase --skip`);
  expect(result.code).toBe(2);
  expect(result.text).toContain("merge backend");
  expect(head(folder)).toBe(before);
  expect(contacts).toBe(0);
  expect(await terminal.line("use-1password git rebase --abort")).toMatchObject({ code: 0 });
  expect(head(folder)).toBe(original);
});

test("a signing child cannot fall back to a different SSH agent", async () => {
  be("works");
  const folder = conflictSeries("delegated-continue");
  await using terminal = app("ghostty", [shells[1][1]], folder);
  const start = await terminal.line("use-1password git rebase main topic");
  expect(start.text).toContain("CONFLICT");
  expect(start.code).not.toBe(0);
  writeFileSync(join(folder, "shared"), "resolved\n");
  must(["git", "add", "shared"], folder);
  const before = head(folder);
  // The ordinary agent has the exact key, so a delegated fallback could succeed.
  // The opted-in operation must use the mock 1Password agent or fail closed.
  be("never answers");
  const result = await terminal.line(`SSH_AUTH_SOCK='${realAgent}' use-1password git rebase --continue`);
  expect(result.code).not.toBe(0);
  expect(result.text).toContain("started a separate process");
  expect(head(folder)).toBe(before);
  expect(contacts).toBe(0);

  be("works");
  expect(await terminal.line("use-1password git commit --no-edit")).toMatchObject({ code: 0 });
  expect(await terminal.line("use-1password git rebase --continue")).toMatchObject({ code: 0 });
  must(["git", "verify-commit", "HEAD~1", "HEAD"], folder);
});

test.each(["rebase", "cherry-pick"] as const)("git %s --skip signs the next commit", async (operation) => {
  be("works");
  const folder = conflictSeries(operation);
  const args = operation === "rebase" ? "main topic" : "main..topic";
  await using terminal = app("ghostty", [shells[1][1]], folder);
  const attempt = await terminal.line(`use-1password git ${operation} ${args}`);
  expect(attempt.code).not.toBe(0);
  expect(attempt.text).toContain("CONFLICT");
  const skipped = await terminal.line(`GIT_TRACE=1 use-1password git ${operation} --skip`);
  expect(skipped).toMatchObject({ code: 0 });
  expect(skipped.text).toMatch(new RegExp(`built-in: git ${operation} --skip\\r?$`, "m"));
  expect(readFileSync(join(folder, "shared"), "utf8")).toBe("main\n");
  expect(readFileSync(join(folder, "next"), "utf8")).toBe("second\n");
  expect(signed(folder)).toBe(true);
  must(["git", "verify-commit", "HEAD"], folder);
});

describe.each(shells)("the owner's %s", (_, shell) => {
  test("signs and connects with 1Password", async () => {
    be("works");
    start();
    await using terminal = app("ghostty", [shell]);
    for (const command of ["use-1password git commit --allow-empty -m test", 'use-1password git cm "two words" --allow-empty', `use-1password git -C '${project}' ci --allow-empty -m test`]) {
      const before = head();
      expect(await terminal.line(command)).toMatchObject({ code: 0 });
      expect(must(["git", "rev-parse", "HEAD~1"])).toBe(before);
      expect(signed()).toBe(true);
      must(["git", "verify-commit", "HEAD"]);
    }
    expect(await terminal.line("use-1password git push")).toMatchObject({ code: 0 });
    expect(await terminal.line("use-1password git fetch")).toMatchObject({ code: 0 });
    expect(await terminal.line("use-1password ssh example.invalid true")).toMatchObject({ code: 0 });
    expect(sshLog().length).toBeGreaterThanOrEqual(3);
    for (const line of sshLog()) expect(line).toStartWith(`${socket} `);

    // A choice in the configuration stays, and so does no signature.
    expect(await terminal.line("use-1password git commit --no-gpg-sign --allow-empty -m test")).toMatchObject({ code: 0 });
    expect(signed()).toBe(false);
    start();
    expect(await terminal.line(`use-1password git -c core.sshCommand='${bin}/ssh -v' fetch`)).toMatchObject({ code: 0 });
    expect(sshLog()[0]).toStartWith("plain -v ");
  });

  test("signs what a rebase and a merge make", async () => {
    be("works");
    must(["git", "switch", "-q", "-c", "topic"]);
    writeFileSync(join(project, "topic"), "1");
    must(["git", "add", "topic"]);
    must(["git", "commit", "-q", "-m", "topic"]);
    must(["git", "switch", "-q", "main"]);
    must(["git", "commit", "-q", "--allow-empty", "-m", "main"]);
    await using terminal = app("ghostty", [shell]);
    expect(await terminal.line("use-1password git rebase main topic")).toMatchObject({ code: 0 });
    expect(signed(project, "topic")).toBe(true);
    expect(await terminal.line("use-1password git switch main; use-1password git merge --no-ff --no-edit topic")).toMatchObject({ code: 0 });
    expect(signed()).toBe(true);
    must(["git", "branch", "-q", "-D", "topic"]);
    must(["git", "rm", "-q", "topic"]);
    must(["git", "commit", "-q", "-m", "clean"]);
  });

  test("says what is wrong, and commits nothing without a signature", async () => {
    await using terminal = app("ghostty", [shell]);
    const before = head();
    for (const [behavior, message] of [
      ["is locked", "the SSH agent offers no key"],
      ["is missing", "the SSH agent does not answer"],
      ["refuses", "no signature. Unlock 1Password"],
    ] as const) {
      be(behavior);
      const result = await terminal.line("use-1password git commit --allow-empty -m test");
      expect(result.text).toContain(`1Password: ${message}`);
      expect(result.code).not.toBe(0);
    }
    expect(head()).toBe(before);
    // A connection goes on with the keys that this machine had before.
    be("is locked");
    start();
    const result = await terminal.line("use-1password git fetch");
    expect(result).toMatchObject({ code: 0 });
    expect(result.text).toContain("offers no key");
    expect(sshLog()[0]).toStartWith("plain ");
  });

  test("shows that it waits, and stops with Ctrl-C", async () => {
    be("never answers");
    await using terminal = app("ghostty", [shell]);
    const before = head();
    await terminal.line("true");
    terminal.type("use-1password git commit --allow-empty -m test\r");
    await terminal.until("1Password: waiting for an answer");
    terminal.type("\x03");
    expect(await terminal.line("true")).toMatchObject({ code: 0 });
    expect(head()).toBe(before);
  });

  test("opts in to only one command in a shared terminal", async () => {
    be("works");
    await using terminal = app("orca-terminal-host", [shell]);
    expect(await terminal.line("use-1password git commit --allow-empty -m test")).toMatchObject({ code: 0 });
    expect(signed()).toBe(true);
    contacts = 0;
    expect(await terminal.line("git commit --allow-empty -m bot")).toMatchObject({ code: 0 });
    expect(await terminal.line("git push")).toMatchObject({ code: 0 });
    expect(signed()).toBe(false);
    expect(contacts).toBe(0);
  });

  test("changes nothing while the switch is off, and only connects without a signing key", async () => {
    be("works");
    await using terminal = app("ghostty", [shell]);
    try {
      writeFileSync(settings, "");
      start();
      expect(await terminal.line("use-1password git commit --allow-empty -m test")).toMatchObject({ code: 0 });
      expect(signed()).toBe(false);
      expect(await terminal.line("use-1password git fetch")).toMatchObject({ code: 0 });
      expect(sshLog()[0]).toStartWith(`${socket} `);
      rmSync(settings);
      contacts = 0;
      start();
      expect(await terminal.line("use-1password git commit --allow-empty -m test; use-1password git fetch")).toMatchObject({ code: 0 });
      expect(signed()).toBe(false);
      expect(sshLog()[0]).toStartWith("plain ");
      expect(contacts).toBe(0);
    } finally {
      turnOn();
    }
  });
});

test("WSL uses the programs of Windows, by hand only", async () => {
  be("works");
  start();
  script(join(bin, "ssh.exe"), `#!/bin/sh\nSSH_AUTH_SOCK=windows exec "${bin}/ssh" "$@"\n`);
  script(join(bin, "ssh-add.exe"), "#!/bin/sh\nexit 0\n");
  script(join(bin, "op-ssh-sign-wsl.exe"), `#!/bin/sh\nSSH_AUTH_SOCK="${realAgent}" exec ssh-keygen "$@"\n`);
  env.WSL_DISTRO_NAME = "Ubuntu";
  try {
    await using terminal = app("orca-terminal-host", [shells[0][1]]);
    expect(await terminal.line("use-1password git commit --allow-empty -m test; and use-1password git push")).toMatchObject({ code: 0 });
    expect(signed()).toBe(true);
    expect(sshLog()[0]).toStartWith("windows ");
    start();
    expect(run(["bash", "-lc", `"${join(work, "bot.sh")}" "${project}"`])).toMatchObject({ code: 0 });
    expect(signed()).toBe(false);
    expect(sshLog()[0]).toStartWith("plain ");
    expect(contacts).toBe(0);
  } finally {
    delete env.WSL_DISTRO_NAME;
  }
});
