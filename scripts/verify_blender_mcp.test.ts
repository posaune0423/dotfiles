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
