/** Run on macOS with Blender, uv, just and Bun. All writable data stays inside the fixture. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative } from "node:path";

type InstalledEntry = {
  command: string;
  args: string[];
  env: Record<string, string>;
  startup_timeout_sec?: number;
};

function write(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function verify(tmp: string) {
  const home = join(tmp, "fixture");
  mkdirSync(home);
  // Blender on macOS can ignore HOME. Its children must also obey the write boundary.
  const fence = [
    "-D",
    `ROOT=${home}`,
    "-p",
    '(version 1)(allow default)(deny file-write*)(allow file-write* (subpath (param "ROOT")) (literal "/dev/null"))',
  ];
  // The frozen install performed by just must also stay in the fixture.
  const checkout = join(home, "checkout");
  mkdirSync(join(checkout, "scripts"), { recursive: true });
  for (const name of ["justfile", "package.json", "bun.lock"]) {
    copyFileSync(join(import.meta.dir, "..", name), join(checkout, name));
  }
  for (const name of new Bun.Glob("blender-mcp*.{ts,py}").scanSync({ cwd: import.meta.dir })) {
    copyFileSync(join(import.meta.dir, name), join(checkout, "scripts", name));
  }
  function run(args: string[], env: NodeJS.ProcessEnv) {
    execFileSync("/usr/bin/sandbox-exec", [...fence, ...args], { env, cwd: checkout, stdio: "inherit" });
  }
  run(
    [
      process.execPath,
      "-e",
      `
    try { require("node:fs").writeFileSync(process.argv[1], ""); }
    catch (err) { if (err.code === "EPERM") process.exit(0); throw err; }
    throw Error("missing filesystem protection");
  `,
      join(tmp, "outside"),
    ],
    { ...process.env, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" },
  );

  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([key]) => !/^(CLAUDE_|CODEX_|ORCA_|BLENDER_|UV_|XDG_|AGENT_ACCOUNT)/.test(key),
    ),
  );
  const resources = join(home, "blender");
  Object.assign(env, {
    HOME: home,
    TMPDIR: home,
    BLENDER_USER_RESOURCES: resources,
    UV_CACHE_DIR: join(home, "cache"),
    BUN_INSTALL_CACHE_DIR: join(home, "bun-cache"),
    UV_TOOL_DIR: join(home, "tools"),
    UV_TOOL_BIN_DIR: join(home, "bin"),
  });
  for (const key of ["CONFIG", "EXTENSIONS", "SCRIPTS"]) {
    const folder = join(resources, key.toLowerCase());
    mkdirSync(folder, { recursive: true });
    env[`BLENDER_USER_${key}`] = folder;
  }
  for (const name of ["uv", "just", "bun"]) {
    let path = Bun.which(name);
    assert(path, `Missing executable: ${name}`);
    if (basename(dirname(path)) === "shims")
      path = execFileSync("mise", ["which", name], { encoding: "utf8" }).trim();
    env.PATH = dirname(path) + delimiter + env.PATH;
  }
  const verifyPaths =
    "import bpy,os,pathlib; " +
    "assert all(pathlib.Path(bpy.utils.user_resource(k)).resolve() == pathlib.Path(os.environ['BLENDER_USER_'+k]) " +
    "for k in ('CONFIG','EXTENSIONS','SCRIPTS')); ";
  const blenderArgs = ["--python-exit-code", "1", "--python-expr"];
  run(
    [
      "blender",
      "-b",
      "--factory-startup",
      ...blenderArgs,
      `${verifyPaths}bpy.context.preferences.system.use_online_access=True; bpy.ops.wm.save_userpref()`,
    ],
    env,
  );
  const prefs = join(resources, "config/userpref.blend");
  assert(statSync(prefs).isFile());

  const desktop = join(home, "Library/Application Support/Claude/claude_desktop_config.json");
  const claude = join(home, ".claude.json");
  const codex = join(home, ".codex/config.toml");
  const routed = join(home, "account with spaces/config.toml");
  write(join(home, ".config/agent-accounts/config"), `dir example codex ${dirname(routed)}\n`);
  const old = { command: "uvx", args: ["blender-mcp"] };
  const client = { keep: true, mcpServers: { legacy: old, other: { command: "keep" } } };
  const custom = { mcpServers: { blender: { command: "different" } } };
  write(desktop, JSON.stringify(client));
  write(
    claude,
    JSON.stringify({
      ...client,
      projects: {
        "with-old": { mcpServers: { blender: old }, keep: true },
        "with-custom": custom,
      },
    }),
  );
  for (const path of [codex, routed]) {
    write(
      path,
      '# keep this comment\n[mcp_servers.blender]\ncommand = "uvx"\nargs = ["blender-mcp"]\nstartup_timeout_sec = 120\n',
    );
  }
  const addons = join(home, "Library/Application Support/Blender/5.0/scripts/addons");
  write(
    join(addons, "addon.py"),
    "# Code created by Siddharth Ahuja: www.github.com/ahujasid © 2025\n" +
      'bl_info = {"author":"BlenderMCP","name":"Blender MCP","version":(1,2)}\nclass BlenderMCPServer: pass\n',
  );
  write(join(addons, "blender_mcp.py"), "# unrelated add-on\n");
  const paths = [desktop, claude, codex, routed];
  const originals = paths.map((path) => readFileSync(path));
  run(["just", "blender-mcp"], env);
  const backups = join(home, ".dotfiles-backup");
  const dirs = readdirSync(backups);
  assert.equal(dirs.length, 1);
  for (const [i, path] of paths.entries()) {
    assert.deepEqual(readFileSync(join(backups, dirs[0], relative(home, path))), originals[i]);
  }
  const binary = join(home, "bin/blender-mcp");
  const local = JSON.parse(readFileSync(claude, "utf8")).projects;
  assert.equal(local["with-old"].mcpServers.blender.command, binary);
  assert(local["with-old"].keep);
  assert.deepEqual(local["with-custom"], custom);
  for (const path of paths) {
    const source = readFileSync(path, "utf8");
    let entry: InstalledEntry;
    if (path.endsWith(".toml")) {
      const data = Bun.TOML.parse(source) as { mcp_servers: { blender: InstalledEntry } };
      entry = data.mcp_servers.blender;
      assert.equal(entry.startup_timeout_sec, 120);
      assert(source.includes("# keep this comment"));
    } else {
      const data = JSON.parse(source);
      assert(data.keep);
      assert.deepEqual(data.mcpServers.other, { command: "keep" });
      assert(!Object.hasOwn(data.mcpServers, "legacy"));
      entry = data.mcpServers.blender;
    }
    assert.equal(entry.command, binary);
    assert.deepEqual(entry.args, []);
    assert.equal(entry.env.BLENDER_MCP_HOST, "127.0.0.1");
    assert.equal(entry.env.BLENDER_MCP_PORT, "9876");
  }
  assert(!existsSync(join(addons, "addon.py")));
  assert.equal(readFileSync(join(addons, "blender_mcp.py"), "utf8"), "# unrelated add-on\n");
  assert(!existsSync(join(home, "Library/Application Support/orca")));
  assert.deepEqual(
    [...new Bun.Glob("**/userpref.blend").scanSync({ cwd: resources })],
    ["config/userpref.blend"],
  );
  run(
    [
      "blender",
      "-b",
      ...blenderArgs,
      verifyPaths +
        'a=bpy.context.preferences.addons["bl_ext.blender_lab.mcp"].preferences; ' +
        'assert (a.host,a.port,a.use_autostart)==("127.0.0.1",9876,True)',
    ],
    env,
  );
  const files = [...paths, prefs, binary];
  const snapshot = () => files.map((path) => [readFileSync(path), statSync(path, { bigint: true }).mtimeNs]);
  const before = snapshot();
  run(["just", "blender-mcp"], env);
  assert.deepEqual(snapshot(), before);
  assert.deepEqual(readdirSync(backups), dirs);
  console.log("OK: client entries, migration, user preferences and repeat provision");
}

if (process.platform !== "darwin") {
  console.error("This integration check needs macOS sandbox-exec and Blender.");
  process.exit(1);
}
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "verify-blender-mcp-")));
try {
  verify(tmp);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
