import { afterEach, beforeEach, expect, test } from "bun:test"
import {
  chmodSync,
  closeSync,
  existsSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  rmdirSync,
  symlinkSync,
  statSync,
  renameSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { profile } from "./chrome-memory-saver"
import { generated, macUsage, type Settings } from "./macos-generated"

let home: string
let root: string
let settings: Settings
let previousHome: string | undefined

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "dotfiles-resources-")))
  previousHome = process.env.HOME
  process.env.HOME = home
  mkdirSync(join(home, "Library", "Caches"), { recursive: true, mode: 0o700 })
  settings = { home, directory: "dotfiles-generated-test", maxBytes: 1, retentionDays: 2, delete: false }
  root = join(home, "Library", "Caches", settings.directory)
})

afterEach(() => {
  if (previousHome === undefined) delete process.env.HOME
  else process.env.HOME = previousHome
  rmSync(home, { recursive: true, force: true })
})

function run(args: string[], options = settings, usage: Parameters<typeof generated>[3] = () => "idle") {
  return generated(options, args, "darwin", usage)
}

async function bundle(label: string, old = true) {
  const entry = join(home, label + ".ts")
  writeFileSync(entry, `console.log("${label}")\n`)
  const id = String(await run(["bundle", entry])).trim()
  const path = join(root, "bundles", id)
  if (old) {
    const past = new Date("2020-01-01T00:00:00Z")
    utimesSync(path, past, past)
  }
  return { id, path, entry }
}

test("initializes a new output path, sends a build there and preserves existing settings on re-run", async () => {
  const excluded = join(home, "prior-exclusion.txt")
  const index = join(home, "Library", "Spotlight-settings-fixture")
  writeFileSync(excluded, "user file")
  writeFileSync(index, JSON.stringify([excluded]))
  await expect(run(["path"])).rejects.toThrow()
  expect(existsSync(root)).toBe(false)
  const work = String(await run(["init"])).trim()
  expect(work).toBe(join(root, "build"))
  writeFileSync(join(work, "cache-test"), "output")
  const built = await bundle("rebuildable")
  expect(String(await run(["bundle", built.entry])).trim()).toBe(built.id)
  expect(Buffer.from(await run(["read", built.id])).toString()).toContain("rebuildable")
  expect(await run(["init"])).toBe(work + "\n")
  expect(readFileSync(join(work, "cache-test"), "utf8")).toBe("output")
  expect(JSON.parse(readFileSync(index, "utf8"))).toEqual([excluded])
  expect(readFileSync(excluded, "utf8")).toBe("user file")
  expect(readdirSync(join(root, "bundles"))).toEqual([built.id])
  expect(existsSync(join(root, ".metadata_never_index"))).toBe(false)
})

test("reports by default; size, age, usage and opt-in must all allow removal", async () => {
  await run(["init"])
  const expired = await bundle("expired")
  const busy = await bundle("busy")
  const unknown = await bundle("unknown")
  const recent = await bundle("recent", false)
  const openState = (path: string) => path === busy.path ? "busy" : path === unknown.path ? "unknown" : "idle"
  const report = await run(["report"], settings, openState)
  expect(report).toContain(`candidate: ${expired.id}`)
  expect(report).toContain(`kept: ${busy.id}`)
  expect(report).toContain(`kept: ${unknown.id}`)
  expect(report).not.toContain(recent.id)
  expect(existsSync(expired.path)).toBe(true)
  await expect(run(["prune"])).rejects.toThrow("Deletion is disabled")
  const enabled = { ...settings, delete: true }
  const noPressure = { ...enabled, maxBytes: 1_000_000 }
  expect(await run(["prune"], noPressure)).not.toContain("removed")
  expect(await run(["prune"], enabled, openState)).toContain(`removed: ${expired.id}`)
  expect(await run(["prune"], enabled, openState)).not.toContain("removed")
  expect([expired, busy, unknown, recent].map(({ path }) => existsSync(path))).toEqual([false, true, true, true])
})

test("preserves protected data, links, altered bundles, arbitrary output and directories", async () => {
  const work = String(await run(["init"])).trim()
  const liveBin = join(root, "bundles")
  const input = await bundle("eligible")
  const hardlinked = await bundle("hardlinked")
  const altered = await bundle("altered")
  const old = new Date("2020-01-01T00:00:00Z")
  const cache = join(work, input.id)
  const hardlink = join(home, "worktree-hard-link")
  const symlink = join(liveBin, "bundle-" + "1".repeat(64) + ".js")
  const directory = join(liveBin, "bundle-" + "2".repeat(64) + ".js")
  const protectedPaths = ["chats/history", ".ssh/key", "src/source.ts", "worktree/.git", "tmp/file", "TimeMachine/snapshot"]
    .map((path) => join(home, path))
  for (const path of protectedPaths) {
    mkdirSync(join(path, ".."), { recursive: true })
    writeFileSync(path, "keep")
    utimesSync(path, old, old)
  }
  writeFileSync(cache, "ordinary build output")
  chmodSync(altered.path, 0o600)
  writeFileSync(altered.path, "user-edited")
  chmodSync(altered.path, 0o400)
  utimesSync(altered.path, old, old)
  linkSync(hardlinked.path, hardlink)
  symlinkSync(protectedPaths[1], symlink)
  mkdirSync(directory)
  const result = await run(["prune"], { ...settings, delete: true })
  expect(result).toContain(`removed: ${input.id}`)
  expect(existsSync(hardlinked.path)).toBe(true)
  expect(readFileSync(altered.path, "utf8")).toBe("user-edited")
  expect(readFileSync(hardlink, "utf8")).toContain("hardlinked")
  expect(readFileSync(symlink, "utf8")).toBe("keep")
  expect(readFileSync(cache, "utf8")).toBe("ordinary build output")
  expect(existsSync(directory)).toBe(true)
  expect(protectedPaths.map((path) => readFileSync(path, "utf8"))).toEqual(Array(6).fill("keep"))
})

test("refuses old or linked roots, a busy lock, invalid settings, wrong permissions and non-Mac runtime", async () => {
  const target = join(home, "protected")
  mkdirSync(target, { mode: 0o700 })
  symlinkSync(target, root)
  await expect(run(["init"])).rejects.toThrow()
  expect(readdirSync(target)).toEqual([])
  rmSync(root)
  mkdirSync(root, { mode: 0o700 })
  await expect(run(["init"])).rejects.toThrow()
  expect(readdirSync(root)).toEqual([])
  rmdirSync(root)
  await run(["init"])
  const { path } = await bundle("keep")
  const enabled = { ...settings, delete: true }
  mkdirSync(join(root, ".lock"))
  await expect(run(["prune"], enabled)).rejects.toThrow("lock state is unknown")
  rmdirSync(join(root, ".lock"))
  await expect(run(["prune"], { ...enabled, directory: "../.." })).rejects.toThrow("Invalid")
  await expect(run(["prune"], { ...enabled, maxBytes: -1 })).rejects.toThrow("Invalid")
  await expect(generated(enabled, ["prune"], "linux")).rejects.toThrow("requires macOS")
  chmodSync(root, 0o755)
  await expect(run(["prune"], enabled)).rejects.toThrow()
  expect(existsSync(path)).toBe(true)
})

test("preserves a replacement link and its target if a candidate changes during inspection", async () => {
  await run(["init"])
  const { id, path } = await bundle("changed")
  const moved = join(home, "moved")
  let inspections = 0
  const report = await run(["prune"], { ...settings, delete: true }, () => {
    if (++inspections === 2) {
      renameSync(path, moved)
      symlinkSync(moved, path)
    }
    return "idle"
  })
  expect(report).toContain(`kept: ${id}`)
  expect(readFileSync(path, "utf8")).toContain("changed")
  expect(readFileSync(moved, "utf8")).toContain("changed")
})

test("prunes later eligible bundles when the oldest becomes busy on recheck", async () => {
  await run(["init"])
  const oldest = await bundle("oldest")
  const middle = await bundle("middle")
  const newest = await bundle("newest")
  const oldestTime = new Date("2019-01-01T00:00:00Z")
  const newestTime = new Date("2021-01-01T00:00:00Z")
  utimesSync(oldest.path, oldestTime, oldestTime)
  utimesSync(newest.path, newestTime, newestTime)
  const maxBytes = statSync(oldest.path).size
  let oldestChecks = 0
  const result = await run(["prune"], { ...settings, maxBytes, delete: true }, (path) => {
    if (path === oldest.path && ++oldestChecks > 1) return "busy"
    return "idle"
  })
  expect(result).toContain(`kept: ${oldest.id}`)
  expect(result).toContain(`removed: ${middle.id}`)
  expect(result).toContain(`removed: ${newest.id}`)
  expect([oldest, middle, newest].map(({ path }) => existsSync(path))).toEqual([true, false, false])
})

test.skipIf(process.platform !== "darwin")("macOS refuses a directory with an additional access grant", async () => {
  await run(["init"])
  const { path } = await bundle("private")
  const result = Bun.spawnSync(["/bin/chmod", "+a", "everyone allow list,search", join(root, "bundles")])
  expect(result.exitCode).toBe(0)
  await expect(run(["prune"], { ...settings, delete: true })).rejects.toThrow("exclusive access")
  expect(existsSync(path)).toBe(true)
})

test.skipIf(process.platform !== "darwin")("macOS lsof detects an open synthetic bundle and permits pruning after close", async () => {
  await run(["init"])
  const { id, path } = await bundle("open")
  const fd = openSync(path, "r")
  try {
    expect(macUsage(path)).toBe("busy")
    expect(String(await run(["prune"], { ...settings, delete: true }, macUsage))).toContain(`kept: ${id}`)
    expect(existsSync(path)).toBe(true)
  } finally {
    closeSync(fd)
  }
  expect(macUsage(path)).toBe("idle")
  expect(String(await run(["prune"], { ...settings, delete: true }, macUsage))).toContain(`removed: ${id}`)
})

function chromePolicies(value: ReturnType<typeof profile>) {
  return value.PayloadContent[0].PayloadContent["com.google.Chrome"].Forced[0].mcx_preference_settings
}

test("renders dedicated enabled and disabled policies, with private runtime exceptions only", () => {
  const local = join(home, "exceptions.json")
  const content = '["example.test","https://.work.example.test:8443","example.test"]'
  writeFileSync(local, content, { mode: 0o600 })
  const existing = join(home, "Library", "Existing-Chrome-policy")
  writeFileSync(existing, '{"ExtensionSettings":{"*":{"installation_mode":"blocked"}}}')
  const enabled = profile("enabled", local)
  expect(chromePolicies(enabled)).toEqual({
    HighEfficiencyModeEnabled: true,
    TabDiscardingExceptions: ["example.test", "https://.work.example.test:8443"],
  })
  expect(profile("enabled", local)).toEqual(enabled)
  const disabled = profile("disabled")
  expect(disabled.PayloadIdentifier).toBe(enabled.PayloadIdentifier)
  expect(chromePolicies(disabled)).toEqual({ HighEfficiencyModeEnabled: false })
  expect(chromePolicies(profile("enabled"))).toEqual({ HighEfficiencyModeEnabled: true })
  expect(readFileSync(local, "utf8")).toBe(content)
  expect(readFileSync(existing, "utf8")).toContain("ExtensionSettings")
})

test("blocks malformed, broad, nonprivate and linked Chrome exceptions without showing their values", () => {
  const path = join(home, "exceptions.json")
  writeFileSync(path, "broken", { mode: 0o600 })
  expect(() => profile("enabled", path)).toThrow("Expected a JSON array")
  writeFileSync(path, '["*","https://example.test/@private"]')
  expect(() => profile("enabled", path)).toThrow("Expected host patterns")
  const linked = join(home, "linked.json")
  symlinkSync(path, linked)
  expect(() => profile("enabled", linked)).toThrow()
  chmodSync(path, 0o644)
  expect(() => profile("enabled", path)).toThrow("private")
  expect(() => profile("disabled", path)).toThrow("Exceptions require")
})

test.skipIf(process.platform !== "darwin")("macOS rejects Chrome exceptions with extra ACL access despite mode 0600", () => {
  const path = join(home, "exceptions.json")
  writeFileSync(path, '["example.test"]', { mode: 0o600 })
  expect(chromePolicies(profile("enabled", path)).TabDiscardingExceptions).toEqual(["example.test"])
  const result = Bun.spawnSync(["/bin/chmod", "+a", "everyone allow read,write", path])
  expect(result.exitCode).toBe(0)
  expect(statSync(path).mode & 0o777).toBe(0o600)
  expect(() => profile("enabled", path)).toThrow("exclusive access")
})

test.skipIf(process.platform !== "darwin")("macOS renders and lints a mobileconfig without installing it", () => {
  const script = new URL("./chrome-memory-saver.ts", import.meta.url).pathname
  const local = join(home, "exceptions.json")
  writeFileSync(local, '["example.test"]', { mode: 0o600 })
  const result = Bun.spawnSync([process.execPath, "--no-env-file", "--no-install", script, "enabled", local])
  expect(result.exitCode).toBe(0)
  const destination = join(home, "example.mobileconfig")
  writeFileSync(destination, result.stdout, { mode: 0o600 })
  expect(Bun.spawnSync(["/usr/bin/plutil", "-lint", destination]).exitCode).toBe(0)
  expect(result.stdout.toString()).toContain("<string>example.test</string>")
  chmodSync(local, 0o644)
  const invalid = Bun.spawnSync([process.execPath, "--no-env-file", "--no-install", script, "enabled", local])
  expect(invalid.exitCode).toBe(1)
  expect(invalid.stdout.length).toBe(0)
})
