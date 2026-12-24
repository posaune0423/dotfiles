import { stringify, TomlDocument } from "@decimalturn/toml-patch";
import { options } from "./blender-mcp-cli";
import { readClientJson } from "./blender-mcp-json";
import { isLegacyAddon } from "./blender-mcp-legacy";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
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

const home = homedir();
const { action, backupDir, dryRun } = options(process.argv.slice(2), home);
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

type Client = { path: string; optInDir?: string };
type Entry = { command?: string; args?: unknown; env?: Record<string, string>; enabled?: boolean };
type Servers = Record<string, Entry>;
type Profile = { mcp_servers?: Servers; mcpServers?: Servers };
type Server = "blender" | "nanobanana";
type OptIn = { path: string; contents: string };
type Migration = {
  path: string;
  original: Buffer;
  rendered: string;
  names: string[];
  optIns: OptIn[];
};

function profiles(): Client[] {
  const paths: Client[] = [
    { path: join(home, ".claude.json"), optInDir: join(home, ".claude") },
    { path: join(home, ".codex/config.toml"), optInDir: join(home, ".codex") },
    { path: join(support, "Claude/claude_desktop_config.json") },
  ];
  function add(folder: string, filename: string) {
    paths.push({ path: appendPath(folder, filename), optInDir: folder });
  }
  for (const [folder, filename, variable] of [
    ["claude-profiles", ".claude.json", "CLAUDE_CONFIG_DIR"],
    ["codex-accounts", "config.toml", "CODEX_HOME"],
  ]) {
    const root = join(support, "orca", folder);
    if (probe(root)?.isDirectory()) {
      for (const name of readdirSync(root).sort()) add(join(root, name, "home"), filename);
    }
    const selected = process.env[variable];
    if (selected) add(selected, filename);
  }
  const routes =
    process.env.AGENT_ACCOUNTS_FILE ??
    appendPath(process.env.XDG_CONFIG_HOME ?? join(home, ".config"), "agent-accounts/config");
  if (probe(routes)?.isFile()) {
    for (const line of readFileSync(routes, "utf8").split(/\r\n|[\r\n]/)) {
      const match = /^dir\s+\S+\s+(claude|codex)\s+(.+)$/.exec(line.trim());
      if (!match) continue;
      add(expandUser(match[2]), match[1] === "claude" ? ".claude.json" : "config.toml");
    }
  }
  return paths;
}

function legacy(entry: Entry) {
  return (
    typeof entry?.command === "string" &&
    basename(entry.command) === "uvx" &&
    Array.isArray(entry.args) &&
    entry.args.length === 1 &&
    entry.args[0] === "blender-mcp"
  );
}

function blenderEntry(current: Entry | undefined, installed?: Entry): Entry {
  const managed = typeof current?.command === "string" && basename(current.command) === "blender-mcp";
  if (managed && !installed) return current;
  const entry = installed ?? {
    command: "blender-mcp",
    args: [],
    env: { BLENDER_MCP_HOST: host, BLENDER_MCP_PORT: port },
  };
  return {
    ...(current && (managed || legacy(current)) ? current : {}),
    ...entry,
    env: { ...(managed ? current?.env : {}), ...entry.env },
  };
}

function optInPath(directory: string, toml: boolean, server: Server) {
  // Preserve symlink/.. semantics, including when the final folder does not exist.
  const folder = resolveToolDirectory(directory);
  // Orca shares non-hidden files from the default Claude home across accounts.
  return toml ? join(folder, `dotfiles-${server}.config.toml`) : join(folder, ".dotfiles-mcp", `${server}.json`);
}

function plan(client: Client, installed?: Entry): Migration | undefined {
  const path = realpathSync.native(client.path);
  const original = readFileSync(path);
  const toml = extname(client.path) === ".toml";
  const key = toml ? "mcp_servers" : "mcpServers";
  try {
    const document = toml ? new TomlDocument(original, { integersAsBigInt: true }) : undefined;
    const config: Profile = document ? document.toJsObject : readClientJson(original);
    if (!config || typeof config !== "object" || Array.isArray(config)) throw new Error();
    const servers = config[key] ?? {};
    if (typeof servers !== "object" || Array.isArray(servers)) throw new Error();
    const names = Object.keys(servers).filter(
      (name) => name === "blender" || name === "nanobanana" || legacy(servers[name]),
    );
    const optIns: OptIn[] = [];
    const directory = client.optInDir;
    if (directory && !dryRun && action !== "verify") {
      const add = (server: Server, entry: Entry) => {
        const destination = optInPath(directory, toml, server);
        const config = toml ? { ...entry } : { type: "stdio", ...entry };
        if (toml && config.enabled === false) config.enabled = true;
        const record = { [key]: { [server]: config } };
        optIns.push({
          path: destination,
          contents: toml ? stringify(record) : `${JSON.stringify(record, null, 2)}\n`,
        });
      };
      const blender = optInPath(directory, toml, "blender");
      if (names.some((name) => name !== "nanobanana") || (installed && !existsSync(blender))) {
        add("blender", blenderEntry(servers.blender, installed));
      }
      if (names.includes("nanobanana")) add("nanobanana", servers.nanobanana);
    }
    if (names.length === 0 && optIns.length === 0) return;
    for (const name of names) delete servers[name];
    if (names.length && !dryRun && action !== "verify") document?.patch(config);
    return {
      path,
      original,
      names,
      optIns,
      rendered: document ? document.toTomlString : `${JSON.stringify(config, null, 2)}\n`,
    };
  } catch {
    // Parser and formatter diagnostics can contain command arguments and env values.
    throw new Error(`Could not migrate MCP entries in ${path}`);
  }
}

function atomicWrite(path: string, contents: string, mode: number, publish: (tmp: string) => void) {
  const tmp = join(dirname(path), `.blender-mcp-${randomUUID()}`);
  const fd = openSync(tmp, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, contents);
    } finally {
      closeSync(fd);
    }
    chmodSync(tmp, mode);
    publish(tmp);
  } finally {
    rmSync(tmp, { force: true });
  }
}

function writeOptIn({ path, contents }: OptIn) {
  if (lstatSync(path, { throwIfNoEntry: false })) {
    if (!lstatSync(path).isFile() || readFileSync(path, "utf8") !== contents)
      throw new Error(`Opt-in already exists with different settings: ${path}`);
    chmodSync(path, 0o600);
    return;
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  atomicWrite(path, contents, 0o600, (tmp) => linkSync(tmp, path));
}

function migrate(clients: Client[], installed?: Entry) {
  const pending: Migration[] = [];
  for (const client of clients) {
    if (!probe(client.path)?.isFile()) continue;
    const migration = plan(client, installed);
    if (migration) pending.push(migration);
  }
  if (dryRun || action === "verify") {
    const seen = new Set<string>();
    for (const { path, names } of pending) {
      if (seen.has(path)) continue;
      seen.add(path);
      for (const name of names) console.log(name.replace(/[\r\n]/g, " "));
    }
    if (action === "verify" && pending.length) process.exitCode = 1;
    return;
  }

  // Save the opt-ins before publishing any removals, including for shared config files.
  const optIns = new Map<string, OptIn>();
  for (const plan of pending) {
    for (const choice of plan.optIns) {
      const previous = optIns.get(choice.path);
      if (previous && previous.contents !== choice.contents)
        throw new Error(`Conflicting MCP entries for ${choice.path}`);
      optIns.set(choice.path, choice);
    }
  }
  for (const choice of optIns.values()) writeOptIn(choice);

  const updated = new Set<string>();
  for (const { path, original, rendered, names } of pending) {
    if (names.length === 0 || updated.has(path)) continue;
    const mode = statSync(path).mode & 0o7777;
    function checkOriginal() {
      if (!readFileSync(path).equals(original))
        throw new Error(`${path} changed during migration; retry with the client closed`);
    }
    checkOriginal();
    if (backupDir !== undefined) {
      const part = relative(realpathSync(home), path);
      const outside = part === ".." || part.startsWith(`..${sep}`) || isAbsolute(part);
      const backup = appendPath(backupDir, outside ? join("nonhome", path) : part);
      mkdirSync(dirname(backup), { recursive: true, mode: 0o700 });
      // A previous attempt may have written the backup before replacing the config.
      if (!lstatSync(backup, { throwIfNoEntry: false })) {
        writeFileSync(backup, original, { flag: "wx", mode: 0o600 });
      } else if (!lstatSync(backup).isFile() || !readFileSync(backup).equals(original)) {
        throw new Error(`Backup already exists with different contents: ${backup}`);
      }
    }
    atomicWrite(path, rendered, mode, (tmp) => {
      checkOriginal();
      renameSync(tmp, path);
    });
    updated.add(path);
    for (const name of names) console.log(name.replace(/[\r\n]/g, " "));
  }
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
  if (action === "migrate" || action === "verify") return migrate(profiles());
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
  const entry = {
    command: binary,
    args: [],
    env: { BLENDER_MCP_HOST: host, BLENDER_MCP_PORT: port, BLENDER_PATH: blender },
  };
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
    migrate(profiles(), entry);
    cleanup();
  } else {
    const directory = process.env.CODEX_HOME ?? join(home, ".codex");
    const path = appendPath(directory, "config.toml");
    if (!probe(path)?.isFile()) throw new Error("The selected Codex profile does not have a config.toml.");
    migrate([{ path, optInDir: directory }], entry);
  }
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
