import { createHash } from "node:crypto";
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
import { basename, dirname, isAbsolute, join, normalize } from "node:path";

const usage =
  "Usage: bun --no-env-file scripts/mise-python-ca.ts <apply|status|remove> <X.Y.Z | --venv /absolute/path>";
const versionPattern = /^\d+\.\d+\.\d+$/;
const template = readFileSync(join(import.meta.dir, "mise-python-ca-hook.py"));
const moduleName = "_dotfiles_mise_python_ca";
const pthName = "dotfiles-mise-python-ca.pth";
const legacyHookHashes = new Set([
  "77c6c82d24894b4e011e41dcd376d082b256f62b15f2b287b622418137737884",
  "8480771c4034ceeef096812e90495f179f5f3d3c82132705498e94567d87d3ae",
]);

type Target = string | { venv: string };
type Probe = {
  bundle: boolean;
  platform: string;
  implementation: string;
  version: string;
  base: string;
  prefix: string;
  stdlib: string;
  ssl: string;
  sitePackages: string;
};
type Options = {
  platform: string;
  data: string;
  probe: (executable: string) => Probe;
};
type StartupFile = { path: string; content: Buffer };

function entry(path: string) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function directory(path: string): string {
  if (!entry(path)?.isDirectory() || realpathSync(path) !== path) {
    throw new Error(`Expected a real directory: ${path}`);
  }
  return path;
}

function venvDirectory(path: string): string {
  if (!isAbsolute(path) || normalize(path) !== path || !entry(path)?.isDirectory()) {
    throw new Error("The venv path must be an absolute, real directory.");
  }
  // Only allow the standard macOS /tmp and /var aliases in the supplied path.
  const canonical = realpathSync(path);
  if (canonical !== path && canonical !== path.replace(/^\/(tmp|var)\//, "/private/$1/")) {
    throw new Error("The venv path must not traverse a symbolic link.");
  }
  return canonical;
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

function baseLayout(installs: string, version: string) {
  if (!versionPattern.test(version)) throw new Error(usage);
  const [major, minor] = version.split(".").map(Number);
  if (major !== 3 || minor >= 18) throw new Error("Executable .pth files require CPython 3 before 3.18.");
  const shortVersion = version.split(".").slice(0, 2).join(".");
  const base = directory(join(installs, "python", version));
  const bin = directory(join(base, "bin"));
  const executable = join(bin, `python${shortVersion}`);
  if (!entry(executable)?.isFile() || realpathSync(join(bin, "python3")) !== executable || !isMachO(executable)) {
    throw new Error("Expected the selected install's Mach-O CPython executable.");
  }
  const stdlib = directory(join(base, "lib", `python${shortVersion}`));
  const ssl = join(stdlib, "ssl.py");
  if (!entry(ssl)?.isFile()) throw new Error("Expected a regular stdlib ssl.py.");
  if (readFileSync(ssl, "utf8").includes("_dotfiles_mise_ca")) {
    throw new Error("Remove the previous draft's ssl.py patch before using this installer.");
  }
  const legacy = join(stdlib, "sitecustomize.py");
  if (entry(legacy)?.isFile() && legacyHookHashes.has(createHash("sha256").update(readFileSync(legacy)).digest("hex"))) {
    throw new Error("Previous draft's sitecustomize hook detected. Remove it with the installer from that revision.");
  }
  return { base, bin, executable, minor, ssl, stdlib, shortVersion, version };
}

function targetLayout(installs: string, target: Target) {
  if (typeof target === "string") {
    const base = baseLayout(installs, target);
    return { ...base, prefix: base.base, sitePackages: directory(join(base.stdlib, "site-packages")) };
  }

  const prefix = venvDirectory(target.venv);
  const config = join(prefix, "pyvenv.cfg");
  if (!entry(config)?.isFile()) throw new Error("Expected a regular pyvenv.cfg.");
  const homes = Array.from(readFileSync(config, "utf8").matchAll(/^home\s*=\s*(.+)$/gm), (match) => match[1].trim());
  if (homes.length !== 1 || !isAbsolute(homes[0])) throw new Error("Expected one absolute home in pyvenv.cfg.");
  const base = baseLayout(installs, basename(dirname(homes[0])));
  if (realpathSync(homes[0]) !== base.bin || !entry(homes[0])?.isDirectory()) {
    throw new Error("The venv must use the selected mise CPython base.");
  }
  if (base.minor < 14) throw new Error("Venv targets require CPython 3.14+ for site-free inspection.");
  const executable = join(directory(join(prefix, "bin")), "python3");
  const interpreter = entry(executable);
  const sameInterpreter = interpreter?.isSymbolicLink()
    ? realpathSync(executable) === base.executable
    : interpreter?.isFile() && interpreter.size === entry(base.executable)?.size &&
      readFileSync(executable).equals(readFileSync(base.executable));
  if (!sameInterpreter) throw new Error("The venv interpreter is not the selected mise CPython executable.");
  const sitePackages = directory(join(prefix, "lib", `python${base.shortVersion}`, "site-packages"));
  return { ...base, executable, prefix, sitePackages };
}

function startupFiles(layout: ReturnType<typeof targetLayout>): StartupFile[] {
  const hook = join(layout.sitePackages, `${moduleName}.py`);
  const path = (value: string) => `os.fsdecode(bytes.fromhex("${Buffer.from(value).toString("hex")}"))`;
  const prefix = layout.prefix === layout.base ? "True" : `os.path.realpath(sys.prefix) == ${path(layout.prefix)}`;
  const script = `
import os, sys
import _frozen_importlib as bootstrap
import _frozen_importlib_external as external

hook = ${path(hook)}
if (sys.platform == "darwin" and ${prefix}
        and os.path.realpath(sys.base_prefix) == ${path(layout.base)}
        and "${moduleName}" not in sys.modules
        and os.path.realpath(hook) == hook and os.path.isfile(hook)):
    spec = external.spec_from_file_location("${moduleName}", hook)
    module = bootstrap.module_from_spec(spec)
    # Read the exact source path without consulting import paths or bytecode caches.
    exec(compile(spec.loader.get_data(hook), hook, "exec"), module.__dict__)
    module._STDLIB = ${path(layout.stdlib)}
    module._configure()
    sys.modules[spec.name] = module
`;
  return [
    { path: hook, content: template },
    {
      path: join(layout.sitePackages, pthName),
      content: Buffer.from(`# Installed by mise-python-ca.ts\nimport sys; exec(${JSON.stringify(script)}, {})\n`),
    },
  ];
}

function installed(file: StartupFile): boolean {
  const info = entry(file.path);
  if (!info) return false;
  if (!info.isFile()) throw new Error(`Not a regular startup file: ${file.path}`);
  const handle = openSync(file.path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = fstatSync(handle);
    if (!opened.isFile() || opened.ino !== info.ino || opened.dev !== info.dev ||
        !readFileSync(handle).equals(file.content)) {
      throw new Error(`Foreign or modified startup file: ${file.path}`);
    }
    return true;
  } finally {
    closeSync(handle);
  }
}

function publish(file: StartupFile) {
  // The hard link publishes completed bytes without overwriting another file.
  const temporary = mkdtempSync(join(dirname(file.path), ".dotfiles-mise-ca-"));
  const source = join(temporary, basename(file.path));
  try {
    writeFileSync(source, file.content, { flag: "wx", mode: 0o644 });
    linkSync(source, file.path);
  } finally {
    if (entry(source)) unlinkSync(source);
    rmdirSync(temporary);
  }
}

// Tests inject disposable layout metadata. The CLI always uses the host platform and probe.
export function manage(command: string, target: Target, options: Options): string {
  if (!["apply", "status", "remove"].includes(command) ||
      (typeof target === "string" && !versionPattern.test(target))) throw new Error(usage);
  if (options.platform !== "darwin") throw new Error("Only macOS mise CPython is supported.");
  if (!isAbsolute(options.data) || !entry(options.data)?.isDirectory()) {
    throw new Error("The mise data directory must be an absolute, real directory.");
  }
  const installs = directory(join(realpathSync(options.data), "installs"));
  directory(join(installs, "python"));
  const layout = targetLayout(installs, target);
  const probe = options.probe(layout.executable);
  if (probe.platform !== "darwin" || probe.implementation !== "cpython" || probe.version !== layout.version ||
      probe.base !== layout.base || probe.prefix !== layout.prefix || probe.stdlib !== layout.stdlib ||
      probe.ssl !== layout.ssl || probe.sitePackages !== layout.sitePackages) {
    throw new Error("Interpreter does not match the selected macOS mise CPython layout.");
  }
  if (command === "apply" && !probe.bundle) {
    throw new Error("The fixed Nix CA bundle is missing, untrusted or unusable.");
  }

  const files = startupFiles(layout);
  const missing = files.filter((file) => !installed(file));
  const state = missing.length === files.length ? "absent" : missing.length ? "partial" : "installed";
  if (command === "status") return `${state}: ${layout.sitePackages}`;
  if (command === "remove") {
    // Disable the .pth before removing its module, after validating both files.
    for (const file of files.reverse()) {
      if (installed(file)) unlinkSync(file.path);
    }
    return `${state === "absent" ? "absent" : "removed"}: ${layout.sitePackages}`;
  }
  if (state === "installed") return `already installed: ${layout.sitePackages}`;

  // A partial exact installation can be repaired with the same command.
  for (const file of missing) publish(file);
  return `installed: ${layout.sitePackages}`;
}

function probe(executable: string): Probe {
  const script = `${template}
import json
import ssl
import sysconfig

path = _nix_bundle()
usable = bool(path and _bundle_is_usable(ssl, path))
print(json.dumps({
    "bundle": usable,
    "platform": sys.platform,
    "implementation": sys.implementation.name,
    "version": ".".join(map(str, sys.version_info[:3])) if sys.version_info.releaselevel == "final" else "",
    "base": os.path.realpath(sys.base_prefix),
    "prefix": os.path.realpath(sys.prefix),
    "stdlib": os.path.dirname(os.path.realpath(ssl.__file__)),
    "ssl": os.path.realpath(ssl.__spec__.origin),
    "sitePackages": os.path.realpath(sysconfig.get_path("purelib")),
}))
`;
  const result = Bun.spawnSync([executable, "-ISB", "-c", script], {
    env: { HOME: homedir(), PATH: "/usr/bin:/bin" },
  });
  if (result.exitCode !== 0) throw new Error("Could not inspect the selected CPython interpreter.");
  return JSON.parse(result.stdout.toString()) as Probe;
}

if (import.meta.main) {
  try {
    const data = Bun.env.MISE_DATA_DIR || join(Bun.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "mise");
    const [, , command, argument, venv] = Bun.argv;
    let target: Target;
    if (Bun.argv.length === 5 && argument === "--venv") target = { venv };
    else if (Bun.argv.length === 4) target = argument;
    else throw new Error(usage);
    if (Bun.env.MISE_INSTALLS_DIR || Bun.env.MISE_INSTALL_STORE_DIR) {
      throw new Error("Only the standard installs directory under the mise data directory is supported.");
    }
    console.log(manage(command, target, { platform: process.platform, data, probe }));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
