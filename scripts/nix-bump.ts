// Move one tool from nix/packages to a new version without waiting for nixpkgs.
//
//   bun scripts/nix-bump.ts list
//   bun scripts/nix-bump.ts <tool> [--now | --version <version>]
//
// By default only versions published at least MIN_AGE_DAYS ago are taken, so a
// hijacked release has time to be noticed and pulled. `--now` takes the newest
// version for a same-day security fix, and `--version` takes exactly that one.
// The script changes lock files only; `just nix-switch` installs the result.
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export const MIN_AGE_DAYS = 3;
const PACKAGES = join(import.meta.dir, "..", "nix", "packages");
const NPM = join(PACKAGES, "npm");
const RELEASES = join(PACKAGES, "releases.json");
const CLAUDE = join(PACKAGES, "claude-code.json");
const CLAUDE_URL = "https://downloads.claude.ai/claude-code-releases";

export type Choice = { now: boolean; version?: string };
export type Published = { version: string; publishedAt: string };
type Release = { repo: string; tag: string; asset: string; sha256: string; bins: Record<string, string> };

/** Newest-by-date version that satisfies the choice. */
export function pick(published: Published[], choice: Choice, now: Date): Published {
  if (choice.version) {
    const exact = published.find((entry) => entry.version === choice.version);
    if (!exact) throw new Error(`version ${choice.version} was not published`);
    return exact;
  }
  const newestAllowed = now.getTime() - (choice.now ? 0 : MIN_AGE_DAYS * 86_400_000);
  const allowed = published
    .filter((entry) => Date.parse(entry.publishedAt) <= newestAllowed)
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt));
  if (!allowed[0]) throw new Error(`no version is ${MIN_AGE_DAYS} days old yet; use --now to take the newest`);
  return allowed[0];
}

/** Stable npm versions up to `latest`, so a backport or prerelease never wins. */
export function stableNpmVersions(time: Record<string, string>, latest: string, deprecated: Set<string>): Published[] {
  return Object.entries(time)
    .filter(([version]) => /^\d+\.\d+\.\d+$/.test(version) && !deprecated.has(version))
    .filter(([version]) => Bun.semver.order(version, latest) <= 0)
    .map(([version, publishedAt]) => ({ version, publishedAt }));
}

async function json<T>(url: string): Promise<T> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return (await response.json()) as T;
}

const write = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

async function bumpNpm(name: string, choice: Choice): Promise<string> {
  const directory = join(NPM, name);
  const manifestPath = join(directory, "package.json");
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const packageName = Object.keys(manifest.dependencies)[0]!;
  const registry = await json<{
    time: Record<string, string>;
    "dist-tags": { latest: string };
    versions: Record<string, { deprecated?: string }>;
  }>(`https://registry.npmjs.org/${packageName.replace("/", "%2f")}`);
  const deprecated = new Set(
    Object.entries(registry.versions).flatMap(([version, entry]) => (entry.deprecated ? [version] : [])),
  );
  const { version } = choice.version
    ? pick(
        Object.entries(registry.time).map(([v, publishedAt]) => ({ version: v, publishedAt })),
        choice,
        new Date(),
      )
    : pick(stableNpmVersions(registry.time, registry["dist-tags"].latest, deprecated), choice, new Date());

  const before = { manifest: readFileSync(manifestPath), lock: readFileSync(join(directory, "package-lock.json")) };
  write(manifestPath, { ...manifest, version, dependencies: { [packageName]: version } });
  // Dependencies follow the same age rule. An empty user config keeps registry
  // tokens and private registries out of the public lock.
  const cutoff = new Date(Date.now() - MIN_AGE_DAYS * 86_400_000).toISOString();
  const install = Bun.spawnSync(
    [
      "npm",
      "install",
      "--package-lock-only",
      "--ignore-scripts",
      "--no-audit",
      "--no-fund",
      "--userconfig=/dev/null",
      "--registry=https://registry.npmjs.org/",
      ...(choice.now || choice.version ? [] : [`--before=${cutoff}`]),
    ],
    { cwd: directory, stdout: "inherit", stderr: "inherit" },
  );
  if (install.exitCode !== 0) {
    writeFileSync(manifestPath, before.manifest);
    writeFileSync(join(directory, "package-lock.json"), before.lock);
    throw new Error(`npm could not lock ${packageName}@${version}; nothing was changed`);
  }
  return version;
}

async function bumpRelease(name: string, choice: Choice): Promise<string> {
  const releases = JSON.parse(readFileSync(RELEASES, "utf8")) as Record<string, Release>;
  const release = releases[name]!;
  const published = await json<
    { tag_name: string; published_at: string; draft: boolean; prerelease: boolean; assets: { name: string; digest: string | null }[] }[]
  >(`https://api.github.com/repos/${release.repo}/releases?per_page=50`);
  const stable = published.filter((entry) => !entry.draft && !entry.prerelease);
  const { version } = pick(
    stable.map((entry) => ({ version: entry.tag_name.replace(/^v/, ""), publishedAt: entry.published_at })),
    choice,
    new Date(),
  );
  const chosen = stable.find((entry) => entry.tag_name.replace(/^v/, "") === version)!;
  const assetName = release.asset.replace("{version}", version);
  const digest = chosen.assets.find((asset) => asset.name === assetName)?.digest;
  if (!digest?.startsWith("sha256:")) throw new Error(`${release.repo} ${chosen.tag_name} has no SHA-256 for ${assetName}`);
  releases[name] = { ...release, tag: chosen.tag_name, sha256: digest.slice("sha256:".length) };
  write(RELEASES, releases);
  return version;
}

async function bumpClaude(choice: Choice): Promise<string> {
  // `stable` trails `latest` by about a week, which is the age rule here.
  const channel = choice.now ? "latest" : "stable";
  const version = choice.version ?? (await (await fetch(`${CLAUDE_URL}/${channel}`)).text()).trim();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error(`unexpected Claude Code version: ${version.slice(0, 40)}`);
  write(CLAUDE, await json(`${CLAUDE_URL}/${version}/manifest.zst.json`));
  return version;
}

function current(): Record<string, string> {
  const npm = readdirSync(NPM).map((name) => [name, JSON.parse(readFileSync(join(NPM, name, "package.json"), "utf8")).version]);
  const releases = Object.entries(JSON.parse(readFileSync(RELEASES, "utf8")) as Record<string, Release>).map(([name, release]) => [
    name,
    release.tag.replace(/^v/, ""),
  ]);
  return Object.fromEntries([...npm, ...releases, ["claude-code", JSON.parse(readFileSync(CLAUDE, "utf8")).version]]);
}

async function main(args: string[]) {
  const [name, ...flags] = args;
  if (!name || name === "list") {
    for (const [tool, version] of Object.entries(current()).sort()) console.log(`${tool} ${version}`);
    return;
  }
  const versionFlag = flags.indexOf("--version");
  const choice: Choice = { now: flags.includes("--now"), version: versionFlag < 0 ? undefined : flags[versionFlag + 1] };
  if (versionFlag >= 0 && !choice.version) throw new Error("--version needs a value");
  const before = current()[name];
  if (!before) throw new Error(`${name} is not in nix/packages; nixpkgs tools move with \`just nix-update\``);
  const after =
    name === "claude-code"
      ? await bumpClaude(choice)
      : existsSync(join(NPM, name))
        ? await bumpNpm(name, choice)
        : await bumpRelease(name, choice);
  console.log(`${name} ${before} -> ${after}`);
}

if (import.meta.main) {
  await main(process.argv.slice(2)).catch((error: Error) => {
    console.error(`[fail] ${error.message}`);
    process.exit(1);
  });
}
