import {
  constants,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  linkSync,
  readSync,
  openSync,
  closeSync,
  fstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
  type Stats,
} from "node:fs"
import { createHash } from "node:crypto"
import { join, resolve } from "node:path"

export type Settings = {
  home: string
  directory: string
  maxBytes: number
  retentionDays: number
  delete: boolean
}

type Usage = "idle" | "busy" | "unknown"
type Bundle = { name: string; stat: Stats }
const bundleName = /^bundle-[a-f0-9]{64}\.js$/
const marker = ".dotfiles-generated-v1"
const markerContents = "dotfiles-generated v1\n"
const dayMs = 86_400_000

function checkSettings(settings: Settings) {
  if (
    typeof settings.home !== "string" ||
    !settings.home.startsWith("/") ||
    !/^dotfiles-generated(?:-[a-z0-9]+)*$/.test(settings.directory) ||
    !Number.isSafeInteger(settings.maxBytes) ||
    settings.maxBytes < 1 ||
    !Number.isSafeInteger(settings.retentionDays) ||
    settings.retentionDays < 1 ||
    settings.retentionDays > 36500 ||
    typeof settings.delete !== "boolean"
  ) {
    throw new Error("Invalid generated-output settings")
  }
}

function directory(path: string, owned = false) {
  const stat = lstatSync(path)
  const unsafeMode = owned ? (stat.mode & 0o7777) !== 0o700 : (stat.mode & 0o022) !== 0
  if (!stat.isDirectory() || stat.uid !== process.getuid!() || unsafeMode) {
    throw new Error("Expected a real directory owned by the current user")
  }
  return stat
}

function checkPrivateAccess(path: string) {
  if (process.platform !== "darwin") return
  const result = Bun.spawnSync(["/bin/ls", "-blde", "--", path], {
    env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 5000,
  })
  // Darwin ls -e prints a separate line for each ACL entry.
  if (!result.success || result.stderr.length !== 0 || result.stdout.toString().trimEnd().includes("\n")) {
    throw new Error("Could not verify exclusive access to the output directory")
  }
}

function sameFile(first: Stats, second: Stats) {
  return first.dev === second.dev && first.ino === second.ino
}

function withOwnedFile<T>(path: string, mode: number, read: (fd: number) => T, expected?: Stats) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (
      !stat.isFile() || stat.nlink !== 1 || stat.uid !== process.getuid!() ||
      (stat.mode & 0o7777) !== mode || (expected && !sameFile(stat, expected))
    ) {
      throw new Error("Expected a private managed file with one link")
    }
    return read(fd)
  } finally {
    closeSync(fd)
  }
}

function matchesBundle(path: string, name: string, expected?: Stats) {
  return withOwnedFile(path, 0o400, (fd) => {
    const hash = createHash("sha256")
    const buffer = Buffer.allocUnsafe(64 * 1024)
    let bytes: number
    while ((bytes = readSync(fd, buffer)) > 0) hash.update(buffer.subarray(0, bytes))
    return `bundle-${hash.digest("hex")}.js` === name
  }, expected)
}

function hashName(contents: Uint8Array) {
  return `bundle-${createHash("sha256").update(contents).digest("hex")}.js`
}

export function macUsage(path: string): Usage {
  try {
    const result = Bun.spawnSync(["/usr/sbin/lsof", "-nP", "-Fpf", "--", path], {
      env: { PATH: "/usr/bin:/usr/sbin", LC_ALL: "C" },
      stdout: "pipe",
      stderr: "pipe",
      timeout: 5000,
    })
    if (result.signalCode || result.stderr.length !== 0) return "unknown"
    if (result.exitCode === 0 && /^p\d+\n/m.test(result.stdout.toString())) return "busy"
    if (result.exitCode === 1 && result.stdout.length === 0) return "idle"
  } catch {
    return "unknown"
  }
  return "unknown"
}

export async function generated(
  settings: Settings,
  args: string[],
  platform = process.platform,
  usage: (path: string) => Usage = macUsage,
): Promise<string | Uint8Array> {
  if (platform !== "darwin") throw new Error("Generated-output management requires macOS")
  if (process.getuid!() === 0) throw new Error("Run as the user who owns the output")
  checkSettings(settings)

  const [command, input] = args
  if (
    (["init", "path", "report", "prune"].includes(command) && args.length !== 1) ||
    (["bundle", "read"].includes(command) && args.length !== 2) ||
    !["init", "path", "bundle", "read", "report", "prune"].includes(command)
  ) {
    throw new Error("Usage: dotfiles-generated init | path | bundle ENTRY | read ID | report | prune")
  }
  if (command === "prune" && !settings.delete) throw new Error("Deletion is disabled in Nix")

  const home = realpathSync(settings.home)
  if (home === "/" || home === "/tmp" || home === "/private/tmp" || home === "/nix" || home.startsWith("/nix/")) {
    throw new Error("Expected a dedicated user home directory")
  }
  const library = join(home, "Library")
  const caches = join(library, "Caches")
  directory(home)
  directory(library)
  const cacheDir = directory(caches)
  const root = join(caches, settings.directory)
  const work = join(root, "build")
  const bundles = join(root, "bundles")
  const stamp = join(root, marker)
  if (command === "init") {
    try {
      mkdirSync(root, { mode: 0o700 })
      mkdirSync(work, { mode: 0o700 })
      mkdirSync(bundles, { mode: 0o700 })
      writeFileSync(stamp, markerContents, { flag: "wx", mode: 0o600 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    }
  }
  const rootStat = directory(root, true)
  if (withOwnedFile(stamp, 0o600, readFileSync).toString() !== markerContents) throw new Error("Unrecognized output root")
  const workDir = directory(work, true)
  const bundleDir = directory(bundles, true)
  if ([rootStat, workDir, bundleDir].some((stat) => stat.dev !== cacheDir.dev)) {
    throw new Error("Output directories must be on the same filesystem")
  }
  if (command === "init" || command === "path") return work + "\n"
  checkPrivateAccess(root)
  checkPrivateAccess(bundles)
  const lock = join(root, ".lock")
  try {
    mkdirSync(lock, { mode: 0o700 })
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new Error("Output is busy or lock state is unknown")
    throw error
  }
  const lockStat = directory(lock, true)
  try {
    const checkRoot = () => {
      if (!sameFile(rootStat, directory(root, true)) || !sameFile(bundleDir, directory(bundles, true))) {
        throw new Error("Output directory changed")
      }
    }
    checkRoot()
    if (command === "bundle") {
      const result = await Bun.build({ entrypoints: [resolve(input)], target: "bun" })
      const [output] = result.outputs
      if (!result.success || result.outputs.length !== 1 || output.kind !== "entry-point" || !output.path.endsWith(".js")) {
        throw new Error("Expected one JavaScript bundle")
      }
      const contents = new Uint8Array(await output.arrayBuffer())
      const name = hashName(contents)
      const path = join(bundles, name)
      checkRoot()
      const stage = mkdtempSync(join(bundles, ".pending-"))
      const pending = join(stage, "bundle.js")
      try {
        writeFileSync(pending, contents, { flag: "wx", mode: 0o400 })
        try {
          linkSync(pending, path)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !matchesBundle(path, name)) throw error
        }
      } finally {
        try {
          unlinkSync(pending)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
        }
        rmdirSync(stage)
      }
      return name + "\n"
    }
    if (command === "read") {
      if (!bundleName.test(input)) throw new Error("Invalid bundle ID")
      const contents = withOwnedFile(join(bundles, input), 0o400, readFileSync)
      if (hashName(contents) !== input) throw new Error("Bundle contents do not match its ID")
      return contents
    }

    const files: Bundle[] = []
    for (const name of readdirSync(bundles)) {
      if (!bundleName.test(name)) continue
      const path = join(bundles, name)
      const stat = lstatSync(path)
      if (
        stat.isFile() && stat.uid === process.getuid!() && stat.nlink === 1 &&
        (stat.mode & 0o7777) === 0o400 && stat.dev === bundleDir.dev
      ) {
        files.push({ name, stat })
      }
    }
    let bytes = files.reduce((total, file) => total + file.stat.size, 0)
    if (!Number.isSafeInteger(bytes)) throw new Error("Bundle size is unknown")
    const lines = [`Bundle bytes: ${bytes}; limit: ${settings.maxBytes}; retention days: ${settings.retentionDays}`]
    const cutoff = Date.now() - settings.retentionDays * dayMs
    const candidates: Bundle[] = []
    files.sort((a, b) => a.stat.mtimeMs - b.stat.mtimeMs)
    for (const file of files) {
      if (bytes <= settings.maxBytes) break
      if (file.stat.mtimeMs >= cutoff) continue
      const path = join(bundles, file.name)
      if (usage(path) !== "idle" || !matchesBundle(path, file.name, file.stat)) {
        lines.push(`kept: ${file.name} (busy, unknown, or invalid)`)
        continue
      }
      candidates.push(file)
      bytes -= file.stat.size
    }
    for (const file of candidates) {
      const path = join(bundles, file.name)
      const state = usage(path)
      checkRoot()
      const current = lstatSync(path)
      if (
        state !== "idle" || !sameFile(file.stat, current) ||
        current.ctimeMs !== file.stat.ctimeMs || current.nlink !== 1
      ) {
        lines.push(`kept: ${file.name} (changed or in use)`)
        continue
      }
      if (command === "prune") unlinkSync(path)
      lines.push(`${command === "prune" ? "removed" : "candidate"}: ${file.name} (${file.stat.size} bytes)`)
    }
    return lines.join("\n") + "\n"
  } finally {
    if (sameFile(rootStat, directory(root, true)) && sameFile(lockStat, directory(lock, true))) rmdirSync(lock)
  }
}

if (import.meta.main) {
  try {
    const settings: Settings = JSON.parse(process.argv[2])
    const result = await generated(settings, process.argv.slice(3))
    await Bun.write(Bun.stdout, result)
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Generated-output operation failed")
    process.exitCode = 1
  }
}
