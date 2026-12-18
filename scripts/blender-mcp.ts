import { TomlDocument } from "@decimalturn/toml-patch";
import { options } from "./blender-mcp-cli";
import { readClientJson } from "./blender-mcp-json";
import { isLegacyAddon } from "./blender-mcp-legacy";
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
import { inspect, isDeepStrictEqual } from "node:util";
import { basename, dirname, extname, isAbsolute, join, relative, sep } from "node:path";

const home = homedir();
const { action, backupDir } = options(process.argv.slice(2), home);
const support = join(home, "Library/Application Support");
const version = "1.0.3";
const git = "https://projects.blender.org/lab/blender_mcp.git";
const host = "127.0.0.1";
const port = "9876";

function run(command: string, args: string[], capture = false): string {
  const result = spawnSync(command, args, {
    stdio: ["inherit", capture ? "pipe" : "inherit", "inherit"],
    maxBuffer: Infinity,
    encoding: "utf8",
  });
  if (result.error) throw result.error;
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} failed (${result.signal ?? result.status})`);
  return result.stdout ?? "";
}

function probe(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOTDIR") throw error;
  }
}

// Preserve .. until symlinks have been followed by the filesystem.
function appendPath(base: string, tail: string) {
  return base ? `${base}/${tail}` : tail;
}

function cleanup() {
  const directory = join(support, "Blender/5.0/scripts/addons");
  if (
    !probe(directory)?.isDirectory() ||
    realpathSync(directory) !== join(realpathSync(home), relative(home, directory))
  )
    return;
  for (const name of ["addon.py", "blender_mcp.py"]) {
    const path = join(directory, name);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
    const source = readFileSync(path);
    if (
      isLegacyAddon(source) &&
      lstatSync(path, { throwIfNoEntry: false })?.isFile() &&
      readFileSync(path).equals(source)
    ) {
      unlinkSync(path);
      console.log(`Removed ${path}`);
    }
  }
}

function expandUser(path: string) {
  const match = /^~([^/]*)(.*)$/.exec(path);
  if (!match) return path;
  if (!match[1]) return home + match[2];
  const user = match[1];
  const folder =
    process.platform === "darwin"
      ? /^dir: (.+)$/m.exec(run("dscacheutil", ["-q", "user", "-a", "name", user], true))?.[1]
      : run("getent", ["passwd", user], true).split(":")[5];
  if (!folder) throw new Error("Could not determine home directory.");
  return folder + match[2];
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
    if (probe(root)?.isDirectory()) {
      for (const name of readdirSync(root)) paths.push(join(root, name, "home", filename));
    }
    const selected = process.env[variable];
    if (selected) paths.push(appendPath(selected, filename));
  }
  const routes =
    process.env.AGENT_ACCOUNTS_FILE ??
    appendPath(process.env.XDG_CONFIG_HOME ?? join(home, ".config"), "agent-accounts/config");
  if (probe(routes)?.isFile()) {
    for (const line of readFileSync(routes, "utf8").split(/\r\n|[\r\n]/)) {
      const match = /^dir\s+\S+\s+(claude|codex)\s+(.+)$/.exec(line.trim());
      if (!match) continue;
      const folder = expandUser(match[2]);
      paths.push(appendPath(folder, match[1] === "claude" ? ".claude.json" : "config.toml"));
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
  const path = realpathSync.native(profile);
  const original = readFileSync(path);
  const toml = extname(profile) === ".toml";
  const document = toml ? new TomlDocument(original) : undefined;
  const doc = document ? document.toJsObject : readClientJson(original);
  const edits = clientEdits(
    doc,
    path,
    toml ? "mcp_servers" : "mcpServers",
    basename(profile) === ".claude.json",
    binary,
    blender,
  );
  let changed = false;
  for (const [keys, value] of edits) {
    let table = doc;
    for (const key of keys.slice(0, -1)) {
      if (!Object.hasOwn(table, key)) {
        Object.defineProperty(table, key, {
          value: {},
          writable: true,
          enumerable: true,
          configurable: true,
        });
      }
      table = table[key];
      if (!table || typeof table !== "object" || Array.isArray(table) || JSON.isRawJSON(table)) {
        throw new Error(`Invalid MCP configuration in ${path}`);
      }
    }
    const key = keys[keys.length - 1];
    if (value === undefined) delete table[key];
    else if (isDeepStrictEqual(table[key], value)) continue;
    else table[key] = value;
    changed = true;
  }
  if (!changed) return;
  if (document) document.patch(doc, { inlineTableStart: 4 });
  const rendered = document ? document.toTomlString : `${JSON.stringify(doc, null, 2)}\n`;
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
      const backup = appendPath(backupDir, outside ? join("nonhome", path) : part);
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
  const registered = statSync(binary, { bigint: true, throwIfNoEntry: false });
  const installed = statSync(join(tool, "bin/blender-mcp"), { bigint: true, throwIfNoEntry: false });
  return (
    registered?.isFile() &&
    installed?.isFile() &&
    registered.dev === installed.dev &&
    registered.ino === installed.ino &&
    source.url === git &&
    source.subdirectory === "mcp" &&
    source.vcs_info?.commit_id === "2cea8d566dde07fbac28a61d698909d69724e853"
  );
}

function resolveToolDirectory(path: string): string {
  const absolute = isAbsolute(path) ? path : appendPath(process.cwd(), path);
  if (existsSync(absolute)) return realpathSync.native(absolute);
  return join(resolveToolDirectory(dirname(absolute)), basename(absolute));
}

function provision() {
  if (action === "cleanup") return cleanup();
  const requested = process.env.BLENDER_PATH ?? "blender";
  const found = Bun.which(requested);
  const blender = found && (requested.includes(sep) ? requested : found);
  if (!blender) throw new Error("Set BLENDER_PATH to the Blender executable.");
  const binDir = run("uv", ["tool", "dir", "--bin"], true).trim();
  // uv may not have created the bin directory before the first install.
  const binary = join(resolveToolDirectory(binDir), "blender-mcp");
  if (!officialServer(binary)) {
    if (action === "codex") throw new Error("Install the official server with just blender-mcp first.");
    run("uv", ["tool", "install", "--python", "3.14", `git+${git}@v${version}#subdirectory=mcp`]);
    if (!officialServer(binary))
      throw new Error(`The installed server does not match Blender Lab v${version}`);
  }
  let paths: string[];
  if (action === "setup") {
    const repos = run(blender, ["-c", "extension", "repo-list"], true);
    if (!repos.split(/\r\n|[\r\n]/).includes("blender_lab:")) {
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
    const path = appendPath(process.env.CODEX_HOME ?? join(home, ".codex"), "config.toml");
    if (!probe(path)?.isFile()) throw new Error("The selected Codex profile does not have a config.toml.");
    paths = [path];
  }
  // pathlib orders components, so a directory sorts before a longer sibling name.
  const ordered = [...new Set(paths)].map((path) => ({ path, key: Buffer.from(path.split(sep).join("\0")) }));
  for (const { path } of ordered.sort((a, b) => a.key.compare(b.key))) {
    if (probe(path)?.isFile()) updateClient(path, binary, blender);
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
