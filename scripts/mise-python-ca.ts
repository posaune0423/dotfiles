import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

const usage = "Usage: bun --no-env-file scripts/mise-python-ca.ts <apply|status|remove> <X.Y.Z>";
const template = readFileSync(join(import.meta.dir, "mise-python-sitecustomize.py"));
type Probe = {
  bundle: boolean;
  platform: string;
  implementation: string;
  version: string;
  base: string;
  stdlib: string;
  ssl: string;
  userSite: string;
  suffixes: string[];
};
type Options = {
  platform: string;
  data: string;
  probe: (executable: string) => Probe;
};

function directory(path: string): string {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory() || realpathSync(path) !== path) {
    throw new Error(`Expected a real directory: ${path}`);
  }
  return path;
}

function isMachO(path: string): boolean {
  const header = Buffer.alloc(4);
  const handle = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    if (readSync(handle, header) !== header.length) return false;
    return ["cffaedfe", "feedfacf", "cafebabe", "cafebabf"].includes(header.toString("hex"));
  } finally {
    closeSync(handle);
  }
}

function hookState(path: string): "absent" | "installed" {
  const entry = lstatSync(path, { throwIfNoEntry: false });
  if (!entry) return "absent";
  if (!entry.isFile()) throw new Error(`Not a regular startup hook: ${path}`);

  const handle = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(handle);
    if (!opened.isFile() || opened.ino !== entry.ino || opened.dev !== entry.dev ||
        !readFileSync(handle).equals(template)) {
      throw new Error(`Foreign or modified startup hook: ${path}`);
    }
    return "installed";
  } finally {
    closeSync(handle);
  }
}

// Tests import this entry point with disposable layout metadata. The CLI always uses the host platform and probe.
export function manage(command: string, version: string, options: Options): string {
  if (!["apply", "status", "remove"].includes(command) || !/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error(usage);
  }
  if (options.platform !== "darwin") throw new Error("Only macOS mise CPython is supported.");
  if (!isAbsolute(options.data) || !lstatSync(options.data, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error("The mise data directory must be an absolute, real directory.");
  }

  // Canonicalize macOS's standard /tmp and /var aliases, then reject symlinks below the data root.
  const installs = directory(join(realpathSync(options.data), "installs"));
  const python = directory(join(installs, "python"));
  const base = directory(join(python, version));
  const shortVersion = version.split(".").slice(0, 2).join(".");
  const bin = directory(join(base, "bin"));
  const executable = join(bin, `python${shortVersion}`);
  if (!lstatSync(executable, { throwIfNoEntry: false })?.isFile() ||
      realpathSync(join(bin, "python3")) !== executable || !isMachO(executable)) {
    throw new Error("Expected the selected install's Mach-O CPython executable.");
  }

  const lib = directory(join(base, "lib"));
  const stdlib = directory(join(lib, `python${shortVersion}`));
  const ssl = join(stdlib, "ssl.py");
  if (!lstatSync(ssl, { throwIfNoEntry: false })?.isFile()) {
    throw new Error("Expected a regular stdlib ssl.py.");
  }
  if (readFileSync(ssl, "utf8").includes("_dotfiles_mise_ca")) {
    throw new Error("Remove the previous draft's ssl.py patch before installing this hook.");
  }

  const probe = options.probe(executable);
  if (probe.platform !== "darwin" || probe.implementation !== "cpython" || probe.version !== version ||
      probe.base !== base || probe.stdlib !== stdlib || probe.ssl !== ssl) {
    throw new Error("Interpreter does not match the selected macOS mise CPython install.");
  }
  if (!probe.bundle) throw new Error("The fixed Nix CA bundle is missing, untrusted or unusable.");

  const hook = join(stdlib, "sitecustomize.py");
  const state = hookState(hook);
  if (command === "remove") {
    if (state === "installed") unlinkSync(hook);
    return `${state === "installed" ? "removed" : "absent"}: ${hook}`;
  }

  for (const dir of [stdlib, join(stdlib, "site-packages"), probe.userSite]) {
    for (const suffix of ["", ".py", ".pyc", ...probe.suffixes]) {
      const candidate = join(dir, `sitecustomize${suffix}`);
      if (candidate !== hook && lstatSync(candidate, { throwIfNoEntry: false })) {
        throw new Error(`Conflicting startup hook: ${candidate}`);
      }
    }
  }
  if (command === "status") return `${state}: ${hook}`;
  if (state === "installed") return `already installed: ${hook}`;

  // A hard link publishes the completed file atomically and refuses an existing destination.
  const temporary = mkdtempSync(join(stdlib, ".dotfiles-mise-ca-"));
  const source = join(temporary, "sitecustomize.py");
  try {
    writeFileSync(source, template, { flag: "wx", mode: 0o644 });
    linkSync(source, hook);
  } finally {
    if (lstatSync(source, { throwIfNoEntry: false })) unlinkSync(source);
    rmdirSync(temporary);
  }
  return `installed: ${hook}`;
}

function probe(executable: string): Probe {
  const script = `${template}
import importlib.machinery
import json
import site
import ssl

path = _nix_bundle()
usable = bool(path and _bundle_is_usable(ssl, path))
print(json.dumps({
    "bundle": usable,
    "platform": sys.platform,
    "implementation": sys.implementation.name,
    "version": ".".join(map(str, sys.version_info[:3])) if sys.version_info.releaselevel == "final" else "",
    "base": os.path.realpath(sys.base_prefix),
    "stdlib": os.path.dirname(os.path.realpath(ssl.__file__)),
    "ssl": os.path.realpath(ssl.__spec__.origin),
    "userSite": site.getusersitepackages(),
    "suffixes": importlib.machinery.EXTENSION_SUFFIXES,
}))
`;
  const result = Bun.spawnSync([executable, "-ISB", "-c", script], {
    env: { HOME: homedir(), PYTHONUSERBASE: Bun.env.PYTHONUSERBASE, PATH: "/usr/bin:/bin" },
  });
  if (result.exitCode !== 0) throw new Error("Could not inspect the selected CPython interpreter.");
  return JSON.parse(result.stdout.toString()) as Probe;
}

if (import.meta.main) {
  try {
    const data = Bun.env.MISE_DATA_DIR || join(Bun.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "mise");
    if (Bun.argv.length !== 4) throw new Error(usage);
    if (Bun.env.MISE_INSTALLS_DIR || Bun.env.MISE_INSTALL_STORE_DIR) {
      throw new Error("Only the standard installs directory under the mise data directory is supported.");
    }
    console.log(manage(Bun.argv[2], Bun.argv[3], { platform: process.platform, data, probe }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
