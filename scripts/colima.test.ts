import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

let home: string;
let env: Record<string, string>;
const docker = ".docker";
const compose = `${docker}/cli-plugins/docker-compose`;
const buildx = `${docker}/cli-plugins/docker-buildx`;
const backup = `${docker}/.dotfiles-colima-plugin-backup`;
const protectedFiles = [
  ".docker/config.json",
  ".docker/contexts/meta/test/meta.json",
  ".colima/default/colima.yaml",
  ".lima/colima/disk",
  ".ssh/config",
  ".ssh/id_ed25519",
];

function write(path: string, content: string, mode?: number) {
  const file = join(home, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, { mode });
}

function link(path: string, target: string) {
  const file = join(home, path);
  mkdirSync(dirname(file), { recursive: true });
  symlinkSync(target, file);
}

function temporaryPlugin(kind: string) {
  const target = `.local/state/colima-nix.test/roots/${kind}/bin/docker-${kind}`;
  write(target, kind, 0o700);
  return join(home, target);
}

function run(script: string, ...args: string[]) {
  return Bun.spawnSync(["sh", `${import.meta.dir}/${script}.sh`, ...args], { env });
}

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "dotfiles-colima-test-"));
  env = {
    HOME: home,
    TMPDIR: home,
    PATH: `${home}/bin:/usr/bin:/bin`,
    XDG_CONFIG_HOME: join(home, "xdg/config"),
    XDG_CACHE_HOME: join(home, "xdg/cache"),
    XDG_DATA_HOME: join(home, "xdg/data"),
    XDG_STATE_HOME: join(home, "xdg/state"),
    COLIMA_HOME: join(home, "colima-override"),
    LIMA_HOME: join(home, "lima-override"),
    DOCKER_CONFIG: join(home, docker),
    DOCKER_HOST: `unix://${home}/dummy.sock`,
    DOCKER_CONTEXT: "desktop-linux",
  };
  for (const path of protectedFiles) write(path, `dummy content for ${path}\n`);
});

afterEach(() => {
  try {
    for (const path of protectedFiles) {
      expect(readFileSync(join(home, path), "utf8")).toBe(`dummy content for ${path}\n`);
    }
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
});

test("preflight refuses an occupied plugin, even when it is an expected temporary link", () => {
  const target = temporaryPlugin("compose");
  link(compose, target);
  const result = run("colima-plugin-links", "check");
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain("docker-compose");
  expect(readlinkSync(join(home, compose))).toBe(target);
});

test("a conflict prevents both plugin moves", () => {
  const target = temporaryPlugin("compose");
  link(compose, target);
  write(buildx, "existing binary");
  expect(run("colima-plugin-links", "migrate").exitCode).toBe(1);
  expect(existsSync(join(home, backup))).toBe(false);
  expect(readlinkSync(join(home, compose))).toBe(target);
  expect(readFileSync(join(home, buildx), "utf8")).toBe("existing binary");
});

test("a swapped or unrelated target is rejected", () => {
  const target = temporaryPlugin("buildx");
  link(compose, target);
  expect(run("colima-plugin-links", "migrate").exitCode).toBe(1);
  expect(readlinkSync(join(home, compose))).toBe(target);
});

test("migrate and restore preserve both symlinks exactly and can be repeated", () => {
  const targets = { compose: temporaryPlugin("compose"), buildx: temporaryPlugin("buildx") };
  link(compose, targets.compose);
  link(buildx, targets.buildx);
  link(`${docker}/cli-plugins/docker-other`, "../unrelated");
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(run("colima-plugin-links", "migrate").exitCode).toBe(0);
    expect(run("colima-plugin-links", "check").exitCode).toBe(0);
    for (const kind of ["compose", "buildx"] as const) {
      expect(readlinkSync(join(home, backup, `docker-${kind}`))).toBe(targets[kind]);
      expect(readFileSync(targets[kind], "utf8")).toBe(kind);
    }
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    expect(run("colima-plugin-links", "restore").exitCode).toBe(0);
    expect(readlinkSync(join(home, compose))).toBe(targets.compose);
    expect(readlinkSync(join(home, buildx))).toBe(targets.buildx);
  }
  expect(readlinkSync(join(home, docker, "cli-plugins/docker-other"))).toBe("../unrelated");
});

test("restore waits for both managed destinations to be cleared", () => {
  const targets = [temporaryPlugin("compose"), temporaryPlugin("buildx")];
  link(compose, targets[0]!);
  link(buildx, targets[1]!);
  expect(run("colima-plugin-links", "migrate").exitCode).toBe(0);
  link(buildx, "missing-managed-target");
  expect(run("colima-plugin-links", "restore").exitCode).toBe(1);
  expect(readlinkSync(join(home, backup, "docker-compose"))).toBe(targets[0]!);
  expect(readlinkSync(join(home, buildx))).toBe("missing-managed-target");
});

test("preflight rejects a symlinked plugin directory", () => {
  write("other/docker-buildx", "outside the managed directory");
  link(`${docker}/cli-plugins`, join(home, "other"));
  expect(run("colima-plugin-links", "check").exitCode).toBe(1);
  expect(run("colima-plugin-links", "migrate").exitCode).toBe(1);
  expect(readFileSync(join(home, "other/docker-buildx"), "utf8")).toBe("outside the managed directory");
});

function stubColima() {
  write("bin/colima", `#!/bin/sh
set -eu
[ "$DOCKER_CONFIG" != "$HOME/.docker" ]
if printenv DOCKER_HOST || printenv DOCKER_CONTEXT; then exit 1; fi
touch "$DOCKER_CONFIG/colima-context"
printf '%s\\n' "$COLIMA_HOME" "$@" > "$HOME/colima-invocation"
`, 0o700);
}

test("the documented Colima launcher preserves exit and signal statuses", () => {
  const docs = readFileSync(join(import.meta.dir, "../docs/colima.md"), "utf8");
  const command = docs.match(/^bun .* -e '[\s\S]*?^' -- start$/m)?.[0];
  if (!command) throw new Error("Missing documented Colima launcher.");
  link("bin/bun", process.execPath);
  const numericSignal = process.platform === "darwin" ? 7 : 40;
  const cases = [["exit 0", 0], ["exit 42", 42], ["kill -TERM $$", 241],
    [`kill -${numericSignal} $$`, 256 - numericSignal]] as const;
  for (const [operation, exitCode] of cases) {
    write("bin/colima-local", `#!/bin/sh\n${operation}\n`, 0o700);
    const result = Bun.spawnSync(["/bin/sh", "-c", command], { env, stdin: "ignore", timeout: 5000 });
    expect({ code: result.exitCode, error: result.stderr.toString() }).toEqual({ code: exitCode, error: "" });
  }
});

test("initializes a new XDG profile with sshfs and leaves context changes in a temporary directory", () => {
  stubColima();
  env.HOME = join(home, "new-home");
  mkdirSync(env.HOME);
  delete env.COLIMA_HOME;
  const colimaHome = join(env.XDG_CONFIG_HOME!, "colima");
  expect(run("colima-local", "init").exitCode).toBe(0);
  expect(readFileSync(join(env.HOME, "colima-invocation"), "utf8").split("\n")).toEqual([
    colimaHome, "start", "--profile", "default", "--runtime", "docker", "--vm-type", "krunkit",
    "--cpus", "4", "--memory", "8", "--mount-type", "sshfs", "--save-config=true",
    "--activate=false", "--ssh-config=false", "--ssh-agent=false", "",
  ]);
  expect(run("colima-local", "socket").stdout.toString().trim()).toBe(`${colimaHome}/default/docker.sock`);
});

test("uses the XDG profile when the legacy Colima symlink is broken", () => {
  stubColima();
  env.HOME = join(home, "new-home");
  delete env.COLIMA_HOME;
  const legacy = join(env.HOME, ".colima");
  const missing = join(home, "missing");
  link("new-home/.colima", missing);
  const colimaHome = join(env.XDG_CONFIG_HOME!, "colima");
  expect(run("colima-local", "socket").stdout.toString().trim()).toBe(`${colimaHome}/default/docker.sock`);
  expect(run("colima-local", "init").exitCode).toBe(0);
  expect(readFileSync(join(env.HOME, "colima-invocation"), "utf8").split("\n")[0]).toBe(colimaHome);
  expect(readlinkSync(legacy)).toBe(missing);
  expect(existsSync(missing)).toBe(false);
});

test("init refuses existing profile files and Lima instances before invoking Colima", () => {
  stubColima();
  expect(run("colima-local", "init").exitCode).toBe(1);
  write("colima-override/other", "keep this");
  write("lima-override/colima/disk", "existing VM");
  expect(run("colima-local", "init").exitCode).toBe(1);
  expect(existsSync(join(home, "colima-invocation"))).toBe(false);
  expect(readFileSync(join(home, "lima-override/colima/disk"), "utf8")).toBe("existing VM");
});

test("ordinary start and stop use the existing profile with a private Docker config", () => {
  stubColima();
  expect(run("colima-local", "start").exitCode).toBe(0);
  expect(readFileSync(join(home, "colima-invocation"), "utf8").split("\n")).toEqual([
    join(home, ".colima"), "start", "--profile", "default", "--save-config=false",
    "--activate=false", "--ssh-config=false", "--ssh-agent=false", "",
  ]);
  expect(run("colima-local", "stop").exitCode).toBe(0);
  expect(readFileSync(join(home, "colima-invocation"), "utf8").split("\n")).toEqual([
    join(home, ".colima"), "stop", "--profile", "default", "",
  ]);
});
