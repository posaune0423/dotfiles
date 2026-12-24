import { afterEach, beforeEach, expect, test } from "bun:test";
import { TomlDocument } from "@decimalturn/toml-patch";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

let home: string;
let bin: string;
beforeEach(() => {
  home = realpathSync.native(mkdtempSync(join(tmpdir(), "blender-mcp-test-")));
  bin = join(home, "bin");
  mkdirSync(bin);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function write(path: string, data: string, mode = 0o600) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data, { mode });
}
function cli(args: string[], env: Record<string, string> = {}) {
  return spawnSync(
    process.execPath,
    ["--no-env-file", "--no-install", join(import.meta.dir, "blender-mcp.ts"), ...args],
    { encoding: "utf8", env: { HOME: home, PATH: bin, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...env } },
  );
}

test("cleanup retains a matching file if Python is missing, and skips unrelated files silently", () => {
  const file = join(home, "Library/Application Support/Blender/5.0/scripts/addons/addon.py");
  const unrelated = 'bl_info = {"name":"Something else"}\n';
  write(file, unrelated);
  expect(cli(["cleanup"]).status).toBe(0);
  const source =
    'bl_info = {"name":"Blender MCP","author":"Siddharth Ahuja"}\nclass BlenderMCPServer: pass\n';
  write(file, source);
  const result = cli(["cleanup"]);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("FileNotFoundError:");
  expect(result.stdout).toBe("");
  expect(readFileSync(file, "utf8")).toBe(source);
  // Use the system interpreter in the isolated home, bypassing any user-specific shims.
  const path = Bun.which("python3", { path: "/usr/bin:/bin" }) ?? Bun.which("python3");
  if (!path) throw new Error("This syntax-check regression needs python3.");
  symlinkSync(path, join(bin, "python3"));
  write(file, `${source}broken = )\n`);
  const malformed = cli(["cleanup"]);
  expect([malformed.status, malformed.stdout, malformed.stderr]).toEqual([0, "", ""]);
  expect(existsSync(file)).toBe(true);
  write(file, `${source}raise RuntimeError("never execute candidate files")\n`);
  expect(cli(["cleanup"]).status).toBe(0);
  expect(existsSync(file)).toBe(false);
});

test("a frozen TOML config keeps comments, order and inline spelling across round trips", () => {
  const prefix =
    '# Codex settings\nmodel = "example"\n[features]\nflags = { beta=false, stable = true } # keep\n';
  const source = `${prefix}\n[mcp_servers.blender]\ncommand = "uvx" # inline\nargs = ["blender-mcp"]\n`;
  const document = new TomlDocument(source);
  const config = document.toJsObject;
  document.patch(config);
  expect(document.toTomlString).toBe(source);
  config.mcp_servers.blender.command = "blender-mcp";
  document.patch(config);
  expect(document.toTomlString).toBe(source.replace('"uvx"', '"blender-mcp"'));
});

test("migrate removes only global registrations, backs them up, and keeps per-server opt-ins", () => {
  const account = "Library/Application Support/orca";
  const codex = [
    ".codex/config.toml",
    `${account}/codex-accounts/example/home/config.toml`,
    "selected/config.toml",
    "second route/config.toml",
  ];
  const claude = [".claude.json", `${account}/claude-profiles/example/home/.claude.json`, "third/.claude.json"];
  const toml = '# keep me\n[mcp_servers.other]\ncommand = "other"\n';
  const originalToml = `${toml}\n[mcp_servers.blender]\ncommand = "uvx"\nargs = ["blender-mcp"]\n\n[mcp_servers.nanobanana]\ncommand = "mcp-nanobanana-go"\n[mcp_servers.nanobanana.env]\nGOOGLE_CLOUD_PROJECT = "fixture-value"\n`;
  const json = '{"keep":9007199254740993,"projects":{"/example":{"mcpServers":{"blender":{}}}}';
  const originalJson = `${json},"mcpServers":{"blender":{"command":"uvx","args":["blender-mcp"]},"nanobanana":{"command":"mcp-nanobanana-go","env":{"GOOGLE_CLOUD_PROJECT":"fixture-value"}},"other":{"command":"other"}}}`;
  for (const path of codex) write(join(home, path), originalToml);
  for (const path of claude) write(join(home, path), originalJson);
  write(join(home, "parent/config.toml"), originalToml);
  mkdirSync(join(home, "selected/sub"));
  symlinkSync(join(home, "selected/sub"), join(home, "parent/link"));
  write(join(home, `${account}/codex-accounts/invalid/home`), "regular file");
  write(join(home, ".config/agent-accounts/config"), "dir a codex ~/second route\rdir b claude ~/third\r");
  const env = { CODEX_HOME: `${join(home, "parent/link")}/..` };
  const dry = cli(["migrate", "--dry-run"], env);
  expect([dry.status, dry.stderr]).toEqual([0, ""]);
  expect(dry.stdout.trim().split("\n").sort()).toEqual(
    [...Array(7).fill("blender"), ...Array(7).fill("nanobanana")],
  );
  expect(readFileSync(join(home, codex[0]), "utf8")).toBe(originalToml);
  expect(existsSync(join(home, ".dotfiles-backup"))).toBe(false);
  expect(existsSync(join(home, ".codex/dotfiles-nanobanana.config.toml"))).toBe(false);
  expect(cli(["verify"], env).status).toBe(1);
  const backups = join(home, "backups");
  const result = cli(["migrate", "--backup-dir", backups], env);
  expect([result.status, result.stderr]).toEqual([0, ""]);
  expect(result.stdout).not.toContain("fixture-value");
  for (const path of codex) {
    const source = readFileSync(join(home, path), "utf8");
    expect(source).toContain(toml);
    expect(Bun.TOML.parse(source)).toEqual({ mcp_servers: { other: { command: "other" } } });
    expect(readFileSync(join(backups, path), "utf8")).toBe(originalToml);
    const optIn = join(home, dirname(path), "dotfiles-nanobanana.config.toml");
    expect(statSync(optIn).mode & 0o777).toBe(0o600);
    expect(Bun.TOML.parse(readFileSync(optIn, "utf8"))).toEqual({
      mcp_servers: { nanobanana: { command: "mcp-nanobanana-go", env: { GOOGLE_CLOUD_PROJECT: "fixture-value" } } },
    });
  }
  for (const path of claude) {
    const source = readFileSync(join(home, path), "utf8");
    expect(source).toContain('"keep": 9007199254740993');
    expect(JSON.parse(source).projects).toEqual(JSON.parse(`${json}}`).projects);
    expect(JSON.parse(source).mcpServers).toEqual({ other: { command: "other" } });
    expect(readFileSync(join(backups, path), "utf8")).toBe(originalJson);
  }
  expect(readFileSync(join(home, "parent/config.toml"), "utf8")).toBe(originalToml);
  expect(cli(["verify"], env).status).toBe(0);
  const again = cli(["migrate", "--backup-dir", backups], env);
  expect([again.status, again.stdout, again.stderr]).toEqual([0, "", ""]);
});

test("Desktop registrations are outside migrate and verify", () => {
  const path = join(home, "Library/Application Support/Claude/claude_desktop_config.json");
  const desktop = '{"mcpServers":{"blender":{"command":"uvx","args":["blender-mcp"]},"nanobanana":{"command":"mcp-nanobanana-go"}}}\n';
  write(path, desktop);
  for (const args of [["verify"], ["migrate", "--dry-run"], ["migrate", "--no-backup"]]) {
    const result = cli(args);
    expect([result.status, result.stdout]).toEqual([0, ""]);
    expect(result.stderr).toBe(args[0] === "verify" ? "Claude Desktop registrations are left unchanged and not checked.\n" : "");
    expect(readFileSync(path, "utf8")).toBe(desktop);
  }
});

test.each(["custom-blender", "blender-mcp"])("migration and setup preserve the custom command %s", (command) => {
  const config = join(home, ".claude.json");
  const path = join(home, ".claude/.dotfiles-mcp/blender.json");
  const custom = {
    type: "stdio",
    command: `/tools/custom/${command}`,
    args: ["--custom"],
    env: { MODE: "fixture" },
  };
  write(config, JSON.stringify({ mcpServers: { blender: custom } }));
  expect(cli(["migrate"]).status).toBe(0);
  const original = readFileSync(path, "utf8");
  expect(JSON.parse(original)).toEqual({ mcpServers: { blender: custom } });
  const { env } = blenderFixture();
  const result = cli(["setup"], env);
  expect([result.status, result.stderr]).toEqual([0, ""]);
  expect(readFileSync(path, "utf8")).toBe(original);
});

test.each(["blender", "blender-alt"])("migration keeps launch settings for legacy %s", (name) => {
  const config = join(home, ".codex/config.toml");
  const path = join(home, ".codex/dotfiles-blender.config.toml");
  const uvx = join(bin, "uvx");
  write(uvx, '#!/bin/sh\n[ "$1" = blender-mcp ] && [ "$LEGACY_MODE" = fixture ]\n', 0o700);
  write(config, `[mcp_servers.${name}]\ncommand = "${uvx}"\nargs = ["blender-mcp"]\nstartup_timeout_sec = 120\n[mcp_servers.${name}.env]\nLEGACY_MODE = "fixture"\n`);
  expect(cli(["migrate"]).status).toBe(0);
  const migrated = readFileSync(path, "utf8");
  const { blender } = (Bun.TOML.parse(migrated) as {
    mcp_servers: { blender: { command: string; args: string[]; env: Record<string, string> } };
  }).mcp_servers;
  expect(blender).toEqual({
    command: uvx, args: ["blender-mcp"], startup_timeout_sec: 120, env: { LEGACY_MODE: "fixture" },
  });
  expect(spawnSync(blender.command, blender.args, { env: blender.env }).status).toBe(0);

  const { env, server, blender: app } = blenderFixture();
  const backup = join(home, "setup-backup");
  const result = cli(["setup", "--backup-dir", backup], env);
  expect([result.status, result.stderr]).toEqual([0, ""]);
  expect(Bun.TOML.parse(readFileSync(path, "utf8"))).toEqual({
    mcp_servers: {
      blender: {
        command: server,
        args: [],
        startup_timeout_sec: 120,
        env: { LEGACY_MODE: "fixture", BLENDER_MCP_HOST: "127.0.0.1", BLENDER_MCP_PORT: "9876", BLENDER_PATH: app },
      },
    },
  });
  expect(readFileSync(join(backup, ".codex/dotfiles-blender.config.toml"), "utf8")).toBe(migrated);
});

test("migration rejects ambiguous aliases before writing any profile", () => {
  const claude = join(home, ".claude.json");
  const codex = join(home, ".codex/config.toml");
  const json = '{"mcpServers":{"nanobanana":{"command":"mcp-nanobanana-go"}}}';
  const toml = ["first", "second"].map((name) => `[mcp_servers.${name}]\ncommand = "uvx"\nargs = ["blender-mcp"]\n`).join("\n");
  write(claude, json);
  write(codex, toml);
  for (const args of [["migrate", "--dry-run"], ["migrate"]]) {
    const result = cli(args);
    expect([result.status, result.stdout]).toEqual([1, ""]);
    expect(result.stderr).toContain("Multiple Blender registrations");
  }
  expect(readFileSync(claude, "utf8")).toBe(json);
  expect(readFileSync(codex, "utf8")).toBe(toml);
  expect(existsSync(join(home, ".dotfiles-backup"))).toBe(false);
  expect(existsSync(join(home, ".claude/.dotfiles-mcp"))).toBe(false);
  expect(existsSync(join(home, ".codex/dotfiles-blender.config.toml"))).toBe(false);
});

function blenderFixture(label = "first") {
  const toolRoot = join(home, "tools");
  const tool = join(toolRoot, "blender-mcp");
  write(join(tool, "bin/blender-mcp"), "#!/bin/sh\nexit 0\n", 0o700);
  write(
    join(tool, "lib/python3.14/site-packages/blender_mcp-1.0.3.dist-info/direct_url.json"),
    JSON.stringify({
      url: "https://projects.blender.org/lab/blender_mcp.git",
      subdirectory: "mcp",
      vcs_info: { commit_id: "2cea8d566dde07fbac28a61d698909d69724e853" },
    }),
  );
  write(join(bin, "uv"), '#!/bin/sh\ncase "$*" in "tool dir") echo "$TEST_TOOL_ROOT";; "tool dir --bin") echo "$TEST_BIN";; *) exit 1;; esac\n', 0o700);
  const location = join(home, label);
  const blender = join(location, "blender");
  const server = join(location, "blender-mcp");
  write(blender, '#!/bin/sh\necho blender_lab:\n', 0o700);
  symlinkSync(join(tool, "bin/blender-mcp"), server);
  return { blender, server, env: { BLENDER_PATH: blender, TEST_TOOL_ROOT: toolRoot, TEST_BIN: location } };
}

test("setup refreshes moved Blender binaries, backs up the opt-in, and skips equal settings", () => {
  write(join(home, ".codex/config.toml"), 'model = "fixture"\n');
  const path = join(home, ".codex/dotfiles-blender.config.toml");
  const first = blenderFixture();
  expect(cli(["setup"], first.env).status).toBe(0);
  write(path, `# keep comment
[mcp_servers.blender]
command = "${first.server}" # keep inline
args = []
startup_timeout_sec = 120
[mcp_servers.blender.env]
BLENDER_MCP_HOST = "127.0.0.1"
BLENDER_MCP_PORT = "9876"
BLENDER_PATH = "${first.blender}"
FIXTURE_SETTING = "fixture"
`);
  const before = readFileSync(path, "utf8");
  const second = blenderFixture("second");
  const backup = join(home, "changed-backup");
  const result = cli(["setup", "--backup-dir", backup], second.env);
  expect([result.status, result.stderr]).toEqual([0, ""]);
  const after = readFileSync(path, "utf8");
  expect(after).toContain("# keep comment");
  expect(Bun.TOML.parse(after)).toEqual({
    mcp_servers: {
      blender: {
        command: second.server,
        args: [],
        startup_timeout_sec: 120,
        env: {
          BLENDER_MCP_HOST: "127.0.0.1", BLENDER_MCP_PORT: "9876",
          BLENDER_PATH: second.blender, FIXTURE_SETTING: "fixture",
        },
      },
    },
  });
  expect(readFileSync(join(backup, ".codex/dotfiles-blender.config.toml"), "utf8")).toBe(before);
  const mtime = statSync(path, { bigint: true }).mtimeNs;
  const noOpBackup = join(home, "noop-backup");
  expect(cli(["setup", "--backup-dir", noOpBackup], second.env).status).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(after);
  expect(statSync(path, { bigint: true }).mtimeNs).toBe(mtime);
  expect(existsSync(noOpBackup)).toBe(false);
});

test("a disabled global Codex registration becomes a launchable opt-in", () => {
  write(
    join(home, ".codex/config.toml"),
    '[mcp_servers.blender]\ncommand = "uvx"\nargs = ["blender-mcp"]\nenabled = false\n',
  );
  expect(cli(["migrate"]).status).toBe(0);
  expect(Bun.TOML.parse(readFileSync(join(home, ".codex/dotfiles-blender.config.toml"), "utf8"))).toEqual({
    mcp_servers: { blender: { command: "uvx", args: ["blender-mcp"], enabled: true } },
  });
});

test("setup resumes when the opt-in was written but the global registration remains", () => {
  const config = join(home, ".claude.json");
  const path = join(home, ".claude/.dotfiles-mcp/blender.json");
  const global = JSON.stringify({ mcpServers: { blender: { command: "uvx", args: ["blender-mcp"], timeout: 120 } } });
  const { env } = blenderFixture();
  write(config, global);
  expect(cli(["setup"], env).status).toBe(0);
  const optIn = readFileSync(path, "utf8");
  write(config, global);
  const result = cli(["setup"], env);
  expect([result.status, result.stderr]).toEqual([0, ""]);
  expect(readFileSync(path, "utf8")).toBe(optIn);
  expect(JSON.parse(readFileSync(config, "utf8"))).toEqual({ mcpServers: {} });
});

test("setup keeps settings that a client saves while Blender is being configured", () => {
  const config = join(home, ".claude.json");
  const { blender, env } = blenderFixture();
  write(config, '{"mcpServers":{"blender":{"command":"uvx","args":["blender-mcp"]}}}');
  const saved = '{"saved":true,"mcpServers":{"blender":{"command":"uvx","args":["blender-mcp"]}}}';
  write(blender, `#!/bin/sh\necho blender_lab:\necho '${saved}' > "$HOME/.claude.json"\n`, 0o700);
  const result = cli(["setup"], env);
  expect([result.status, result.stderr]).toEqual([0, ""]);
  expect(JSON.parse(readFileSync(config, "utf8"))).toEqual({ saved: true, mcpServers: {} });
});
