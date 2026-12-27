import type { Finding, Host } from "./host";

/**
 * The dotfile links point into this clone, so what is checked out there is live.
 * `ls-remote` asks GitHub without moving origin/main in the clone.
 */
export async function cloneState(host: Host, checkout: string): Promise<Finding[]> {
  const git = (...args: string[]) => host.run(["git", "--no-optional-locks", "-C", checkout, ...args]);
  const drift = (text: string): Finding => ({ area: "clone", state: "drift", text });
  const unknown = (text: string): Finding => ({ area: "clone", state: "unknown", text });

  const [status, branch, head, remote] = await Promise.all([
    git("status", "--porcelain"),
    git("branch", "--show-current"),
    git("rev-parse", "HEAD"),
    git("ls-remote", "origin", "refs/heads/main"),
  ]);
  if (!status.ok || !branch.ok || !head.ok) {
    const error = [status, branch, head].find(({ ok }) => !ok)?.error;
    return [unknown(`could not check ${checkout}: ${error}`)];
  }

  const findings: Finding[] = [];
  const changed = status.stdout.split("\n").filter((line) => line !== "");
  if (changed.length > 0)
    findings.push(drift(`uncommitted changes in ${checkout}:\n${changed.map((line) => `    ${line}`).join("\n")}`));
  if (branch.stdout.trim() !== "main") findings.push(drift(`on ${branch.stdout.trim() || "no branch"}, not on main`));

  const main = remote.stdout.split("\t")[0]?.trim();
  if (!remote.ok || !main) {
    findings.push(unknown(`could not ask GitHub for origin/main: ${remote.error || "it has no main branch"}`));
    return findings;
  }
  if (main === head.stdout.trim()) return findings;
  const fetched = await git("cat-file", "-e", `${main}^{commit}`);
  if (!fetched.ok) {
    findings.push(drift("origin/main has commits that this clone has not fetched, so it is behind"));
    return findings;
  }
  const counts = await git("rev-list", "--left-right", "--count", `HEAD...${main}`);
  const [ahead, behind] = counts.stdout.trim().split(/\s+/);
  if (!counts.ok || ahead === undefined || behind === undefined) {
    findings.push(unknown(`could not compare with origin/main: ${counts.error}`));
  } else {
    findings.push(drift(`${behind} commits behind and ${ahead} commits ahead of origin/main`));
  }
  return findings;
}
