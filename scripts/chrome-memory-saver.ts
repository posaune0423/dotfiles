import { constants, closeSync, fstatSync, openSync, readFileSync } from "node:fs"
import { checkPrivateAccess } from "./macos-private-access"

type Mode = "enabled" | "disabled"
const profileId = "org.dotfiles.chrome-memory-saver"
const profileLabel = "Dotfiles Chrome Memory Saver"

function exceptionsFromFile(path: string) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== process.getuid!() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0) {
      throw new Error("Expected a private exceptions file owned by the current user")
    }
    if (stat.size > 64 * 1024) throw new Error("Exceptions file is too large")
    checkPrivateAccess(path, "the exceptions file", stat)
    let patterns: unknown
    try {
      patterns = JSON.parse(readFileSync(fd, "utf8"))
    } catch {
      throw new Error("Expected a JSON array of Chrome URL patterns")
    }
    // Supports plain DNS names, the exact-host dot prefix, and optional http(s)
    // schemes and ports. Keep private values out of diagnostics.
    const pattern = /^(?:(?:https?):\/\/)?\.?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)*[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?::[1-9][0-9]{0,4})?$/i
    if (!Array.isArray(patterns) || patterns.some(
      (value) => typeof value !== "string" || value.length > 300 || !pattern.test(value) ||
        Number(value.match(/:(\d+)$/)?.[1] ?? 0) > 65535
    )) {
      throw new Error("Expected host patterns with optional http(s) scheme, exact-host dot prefix, and port")
    }
    return [...new Set<string>(patterns)]
  } finally {
    closeSync(fd)
  }
}

export function profile(mode: Mode, path?: string) {
  if (mode !== "enabled" && mode !== "disabled") throw new Error("Invalid Chrome Memory Saver mode")
  if (mode === "disabled" && path) throw new Error("Exceptions require enabled Memory Saver")
  const patterns = path ? exceptionsFromFile(path) : []
  const policies = {
    HighEfficiencyModeEnabled: mode === "enabled",
    ...(patterns.length > 0 ? { TabDiscardingExceptions: patterns } : {}),
  }
  return {
    PayloadType: "Configuration",
    PayloadIdentifier: profileId,
    PayloadDisplayName: profileLabel,
    PayloadUUID: "5053FFB3-0BF0-4ECB-8DB3-DC1557ACAAB0",
    PayloadVersion: 1,
    PayloadContent: [{
      PayloadType: "com.apple.ManagedClient.preferences",
      PayloadIdentifier: profileId + ".settings",
      PayloadDisplayName: profileLabel,
      PayloadUUID: "459BC6F8-A860-40FC-9BB3-0AC6A1251D20",
      PayloadVersion: 1,
      PayloadContent: {
        "com.google.Chrome": { Forced: [{ mcx_preference_settings: policies }] },
      },
    }],
  }
}

if (import.meta.main) {
  try {
    const [, , mode, ...args] = process.argv
    if (process.platform !== "darwin") throw new Error("Profile generation requires macOS")
    if (args.length > 1 || (mode !== "enabled" && mode !== "disabled")) {
      throw new Error("Usage: dotfiles-chrome-memory-saver [exceptions.json]")
    }
    const data = profile(mode, args[0])
    const result = Bun.spawnSync(["/usr/bin/plutil", "-convert", "xml1", "-o", "-", "-"], {
      stdin: Buffer.from(JSON.stringify(data)),
      stderr: "pipe",
      stdout: "pipe",
    })
    if (!result.success) throw new Error("Could not render the configuration profile")
    await Bun.write(Bun.stdout, result.stdout)
  } catch {
    console.error("Could not generate the Chrome profile. Check the mode and permissions and format of the exceptions file.")
    process.exitCode = 1
  }
}
