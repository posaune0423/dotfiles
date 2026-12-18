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

test("setup skips non-directory profiles, reads CR routes, and resolves symlink/.. physically", () => {
  const tool = join(home, "uv-tools/blender-mcp");
  write(
    join(bin, "uv"),
    '#!/bin/sh\ncase "$*" in "tool dir") echo "$HOME/uv-tools";; "tool dir --bin") echo "$HOME/bin";; *) exit 1;; esac\n',
    0o700,
  );
  write(join(bin, "blender"), "#!/bin/sh\nexit 0\n", 0o700);
  write(join(tool, "bin/blender-mcp"), "fixture");
  symlinkSync(join(tool, "bin/blender-mcp"), join(bin, "blender-mcp"));
  write(
    join(tool, "lib/python3.14/site-packages/blender_mcp-1.0.3.dist-info/direct_url.json"),
    JSON.stringify({
      url: "https://projects.blender.org/lab/blender_mcp.git",
      subdirectory: "mcp",
      vcs_info: { commit_id: "2cea8d566dde07fbac28a61d698909d69724e853" },
    }),
  );
  const source = '# comment\n[mcp_servers.blender]\ncommand = "uvx"\nargs = ["blender-mcp"]\n';
  for (const folder of ["parent", "selected", "second route"])
    write(join(home, folder, "config.toml"), source);
  mkdirSync(join(home, "selected/sub"));
  symlinkSync(join(home, "selected/sub"), join(home, "parent/link"));
  write(join(home, "Library/Application Support/orca/codex-accounts/account/home"), "regular file");
  write(join(home, ".config/agent-accounts/config"), "dir a codex ~/second route\rdir b claude ~/third\r");
  write(join(home, "third/.claude.json"), '{"keep":9007199254740993}');
  const result = cli(["setup", "--no-backup"], { CODEX_HOME: `${join(home, "parent/link")}/..` });
  expect(result.stderr).toBe("");
  expect(result.status).toBe(0);
  expect(readFileSync(join(home, "parent/config.toml"), "utf8")).toBe(source);
  for (const folder of ["selected", "second route"]) {
    expect(readFileSync(join(home, folder, "config.toml"), "utf8")).toContain(join(bin, "blender-mcp"));
  }
  const json = readFileSync(join(home, "third/.claude.json"), "utf8");
  expect(json).toContain('"keep": 9007199254740993');
  expect(JSON.parse(json).mcpServers.blender.command).toBe(join(bin, "blender-mcp"));
});
