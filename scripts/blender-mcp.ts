import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { inspect } from "node:util";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";

const [python, action, backupDir] = process.argv.slice(2);
const home = homedir();
const support = join(home, "Library/Application Support");
const version = "1.0.3";
const git = "https://projects.blender.org/lab/blender_mcp.git";
const host = "127.0.0.1";
const port = "9876";
const codec = join(import.meta.dir, "blender-mcp-formats.py");

function run(command: string, args: string[], capture = false, input?: Buffer | string): string {
  const result = spawnSync(command, args, {
    input,
    stdio: [input === undefined ? "inherit" : "pipe", capture ? "pipe" : "inherit", "inherit"],
    maxBuffer: Infinity,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed (${result.signal ?? result.status})`);
  return result.stdout ?? "";
}

function cleanup() {
  const directory = join(support, "Blender/5.0/scripts/addons");
  if (
    !statSync(directory, { throwIfNoEntry: false })?.isDirectory() ||
    realpathSync(directory) !== join(realpathSync(home), relative(home, directory))
  )
    return;
  for (const name of ["addon.py", "blender_mcp.py"]) {
    const path = join(directory, name);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
    const source = readFileSync(path);
    const info = JSON.parse(run(python, [codec, "addon"], true, source)) as {
      name: string | null;
      author: string | null;
      classes: string[];
    } | null;
    if (!info || !["Blender MCP", "MCP for Blender"].includes(info.name ?? "")) continue;
    const credit = "# Code created by Siddharth Ahuja: www.github.com/ahujasid ";
    const credited =
      info.author === "Siddharth Ahuja" ||
      (info.author === "BlenderMCP" && source.subarray(0, credit.length).toString() === credit);
    if (credited && info.classes.includes("BlenderMCPServer")) {
      unlinkSync(path);
      console.log(`Removed ${path}`);
    }
  }
}

function profiles(): string[] {
  const paths = [
    join(support, "Claude/claude_desktop_config.json"),
    join(home, ".claude.json"),
    join(home, ".codex/config.toml"),
  ];
  for (const [folder, filename, variable] of [
    ["claude-profiles", ".claude.json", "CLAUDE_CONFIG_DIR"],
    ["codex-accounts", "config.toml", "CODEX_HOME"],
  ]) {
    const root = join(support, "orca", folder);
    if (statSync(root, { throwIfNoEntry: false })?.isDirectory()) {
      for (const name of readdirSync(root)) paths.push(join(root, name, "home", filename));
    }
    const selected = process.env[variable];
    if (selected) paths.push(join(selected, filename));
  }
  const routes =
    process.env.AGENT_ACCOUNTS_FILE ??
    join(process.env.XDG_CONFIG_HOME ?? join(home, ".config"), "agent-accounts/config");
  if (statSync(routes, { throwIfNoEntry: false })?.isFile()) {
    for (const line of readFileSync(routes, "utf8").split(/\r?\n/)) {
      const match = /^dir\s+\S+\s+(claude|codex)\s+(.+)$/.exec(line.trim());
      if (!match) continue;
      const folder = match[2].startsWith("~") ? run(python, [codec, "expanduser", match[2]], true) : match[2];
      paths.push(join(folder, match[1] === "claude" ? ".claude.json" : "config.toml"));
    }
  }
  return paths;
}

type Entry = { command?: string; args?: unknown };
type Servers = Record<string, Entry>;
type Profile = {
  mcp_servers?: Servers;
  mcpServers?: Servers;
  projects?: Record<string, { mcpServers?: Servers }>;
};
type Edit = [string[], string | string[]] | [string[]];

function legacy(entry: Entry) {
  return (
    typeof entry?.command === "string" &&
    basename(entry.command) === "uvx" &&
    Array.isArray(entry.args) &&
    entry.args.length === 1 &&
    entry.args[0] === "blender-mcp"
  );
}

function clientEdits(
  doc: Profile,
  path: string,
  key: "mcp_servers" | "mcpServers",
  claude: boolean,
  binary: string,
  blender: string,
): Edit[] {
  const servers = doc[key] ?? {};
  const entry = servers.blender;
  if (entry && Object.keys(entry).length && !legacy(entry) && entry.command !== binary) {
    throw new Error(`ValueError: Another server owns 'blender' in ${path}`);
  }
  const edits: Edit[] = [];
  function configure(keys: string[]) {
    edits.push([[...keys, "command"], binary], [[...keys, "args"], []]);
    if (claude) edits.push([[...keys, "type"], "stdio"]);
    for (const [name, value] of Object.entries({
      BLENDER_MCP_HOST: host,
      BLENDER_MCP_PORT: port,
      BLENDER_PATH: blender,
    })) {
      edits.push([[...keys, "env", name], value]);
    }
  }
  configure([key, "blender"]);
  if (claude) {
    for (const [project, data] of Object.entries(doc.projects ?? {})) {
      for (const [name, local] of Object.entries(data.mcpServers ?? {})) {
        if (legacy(local)) configure(["projects", project, "mcpServers", name]);
      }
    }
  }
  for (const [name, other] of Object.entries(servers)) {
    if (name !== "blender" && legacy(other)) edits.push([[key, name]]);
  }
  return edits;
}

function updateClient(profile: string, binary: string, blender: string) {
  const path = realpathSync(profile);
  const original = readFileSync(path);
  const toml = extname(profile) === ".toml";
  const format = toml ? "toml" : "json";
  const doc: Profile = JSON.parse(run(python, [codec, "view", format], true, original));
  const edits = clientEdits(
    doc,
    path,
    toml ? "mcp_servers" : "mcpServers",
    basename(profile) === ".claude.json",
    binary,
    blender,
  );
  const patch = Buffer.concat([Buffer.from(`${JSON.stringify(edits)}\n`), original]);
  const rendered = run(python, [codec, "render", format], true, patch);
  if (!rendered) return;
  const tmp = join(dirname(path), `.blender-mcp-${randomUUID()}`);
  const fd = openSync(tmp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, rendered);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, statSync(path).mode & 0o7777);
    function checkOriginal(phase: string) {
      if (!readFileSync(path).equals(original))
        throw new Error(`RuntimeError: ${path} changed during ${phase}; retry with the client closed`);
    }
    checkOriginal("provisioning");
    if (backupDir !== undefined) {
      const part = relative(realpathSync(home), path);
      const outside = part === ".." || part.startsWith(`..${sep}`) || isAbsolute(part);
      const backup = join(backupDir, outside ? join("nonhome", path) : part);
      mkdirSync(dirname(backup), { recursive: true });
      writeFileSync(backup, original, { flag: "wx", mode: 0o600 });
    }
    checkOriginal("backup");
    renameSync(tmp, path);
  } finally {
    rmSync(tmp, { force: true });
  }
  console.log(`Updated ${path}`);
}

function officialServer(binary: string) {
  const tool = join(run("uv", ["tool", "dir"], true).trim(), "blender-mcp");
  const pattern = `lib/python*/site-packages/blender_mcp-${version}.dist-info/direct_url.json`;
  const files = existsSync(tool)
    ? [...new Bun.Glob(pattern).scanSync({ cwd: tool, followSymlinks: true })]
    : [];
  const source = files.length === 1 ? JSON.parse(readFileSync(join(tool, files[0]), "utf8")) : {};
  const a = statSync(binary, { bigint: true, throwIfNoEntry: false });
  const b = statSync(join(tool, "bin/blender-mcp"), { bigint: true, throwIfNoEntry: false });
  return (
    a?.isFile() &&
    b?.isFile() &&
    a.dev === b.dev &&
    a.ino === b.ino &&
    source.url === git &&
    source.subdirectory === "mcp" &&
    source.vcs_info?.commit_id === "2cea8d566dde07fbac28a61d698909d69724e853"
  );
}

function provision() {
  if (!python || !["setup", "cleanup", "codex"].includes(action))
    throw new Error("Run just blender-mcp [setup|cleanup|codex].");
  if (action === "cleanup") return cleanup();
  const requested = process.env.BLENDER_PATH ?? "blender";
  const found = Bun.which(requested);
  const blender = found && (requested.includes(sep) ? requested : found);
  if (!blender) throw new Error("Set BLENDER_PATH to the Blender executable.");
  const binDir = run("uv", ["tool", "dir", "--bin"], true).trim();
  // uv may not have created the bin directory before the first install.
  const binary = join(run(python, [codec, "resolve", binDir], true), "blender-mcp");
  if (!officialServer(binary)) {
    if (action === "codex") throw new Error("Install the official server with just blender-mcp first.");
    run("uv", ["tool", "install", "--python", "3.14", `git+${git}@v${version}#subdirectory=mcp`]);
    if (!officialServer(binary))
      throw new Error(`The installed server does not match Blender Lab v${version}`);
  }
  let paths: string[];
  if (action === "setup") {
    const repos = run(blender, ["-c", "extension", "repo-list"], true);
    if (!repos.split(/\r?\n/).includes("blender_lab:")) {
      run(blender, [
        "-c",
        "extension",
        "repo-add",
        "blender_lab",
        "--name",
        "Blender Lab",
        "--url",
        "https://lab.blender.org/",
      ]);
    }
    run(blender, [
      "-b",
      "--disable-autoexec",
      "--python-exit-code",
      "1",
      "--python",
      join(import.meta.dir, "blender-mcp-addon.py"),
      "--",
      version,
      host,
      port,
    ]);
    paths = profiles();
  } else {
    const path = join(process.env.CODEX_HOME ?? join(home, ".codex"), "config.toml");
    if (!statSync(path, { throwIfNoEntry: false })?.isFile())
      throw new Error("The selected Codex profile does not have a config.toml.");
    paths = [path];
  }
  // pathlib orders components, so a directory sorts before a longer sibling name.
  const ordered = [...new Set(paths)].map((path) => ({ path, key: Buffer.from(path.split(sep).join("\0")) }));
  for (const { path } of ordered.sort((a, b) => a.key.compare(b.key))) {
    if (statSync(path, { throwIfNoEntry: false })?.isFile()) updateClient(path, binary, blender);
  }
  if (action === "setup") cleanup();
}

try {
  provision();
} catch (error) {
  const fsError = error as NodeJS.ErrnoException;
  if (fsError.code === "EEXIST" && fsError.path) {
    console.error(`FileExistsError: [Errno 17] File exists: ${inspect(fsError.path)}`);
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exitCode = 1;
}
