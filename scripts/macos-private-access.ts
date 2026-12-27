import { lstatSync, type Stats } from "node:fs"

export function checkPrivateAccess(path: string, description: string, opened?: Stats) {
  if (process.platform !== "darwin") return
  const fail = () => new Error(`Could not verify exclusive access to ${description}`)
  function verifyIdentity() {
    if (!opened) return
    const current = lstatSync(path)
    if (current.dev !== opened.dev || current.ino !== opened.ino || current.ctimeMs !== opened.ctimeMs) {
      throw fail()
    }
  }

  verifyIdentity()
  const result = Bun.spawnSync(["/bin/ls", "-blde", "--", path], {
    env: { PATH: "/usr/bin:/bin", LC_ALL: "C" },
    stdout: "pipe",
    stderr: "pipe",
    timeout: 5000,
  })
  // Darwin ls -e prints a separate line for each ACL entry. Reject any ACL.
  const line = result.stdout.toString().trimEnd()
  if (!result.success || result.stderr.length !== 0 || !line || line.includes("\n")) throw fail()
  verifyIdentity()
}
