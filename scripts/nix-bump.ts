// Move the packages and apps that nix/packages pins, without waiting for nixpkgs.
//
//   bun scripts/nix-bump.ts                    (every flake input and every entry here)
//   bun scripts/nix-bump.ts <flake input>
//   bun scripts/nix-bump.ts list
//   bun scripts/nix-bump.ts outdated
//   bun scripts/nix-bump.ts <name> [--now | --version <version>]
//   bun scripts/nix-bump.ts apps      (only the names in apps.json)
//   bun scripts/nix-bump.ts <Homebrew cask> --team <Apple team ID> [--app <name.app>]   (add an app)
//   bun scripts/nix-bump.ts seeds     (every seed/<name>)
//
// By default only versions published at least MIN_AGE_DAYS ago are taken, so a
// hijacked release has time to be noticed and pulled. Apps wait APP_MIN_AGE_DAYS. `--now` takes the newest
// version for a same-day security fix. Both only ever move up; `--version`
// takes exactly that version, also a lower one.
// The script changes lock files only; `just apply` installs the result.
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const MIN_AGE_DAYS = 3;
/**
 * Six hours for apps.json and seeds.json. A hijacked download or cask does not
 * build there: the app needs the vendor's own Developer ID signature. What is left
 * is a vendor whose release process was taken over, and the self-updating copy of
 * the same app would have no delay at all. The hours skip releases that are
 * replaced on the same day. Three days would stop apps that publish daily, because
 * the cask API offers only the newest version. Nothing else has that check.
 */
export const APP_MIN_AGE_DAYS = 0.25;
const DAY = 86_400_000;
const BREW_API = "https://formulae.brew.sh/api";

export type Choice = { now: boolean; version?: string };
export type Published = { version: string; publishedAt: string };
/** Everything outside this script, so tests can replace it. */
export type Deps = {
  /** The nix/packages folder. */
  packages: string;
  fetchText: (url: string) => Promise<string>;
  /** Runs a command and returns its stdout; throws when it fails. */
  run: (command: string[], cwd: string) => string;
  now: Date;
};
type Source = {
  minAgeDays: number;
  current: () => Record<string, string>;
  published: (name: string, choice: Choice) => Promise<Published[]>;
  lock: (name: string, target: Published, choice: Choice) => Promise<void>;
};
type Release = {
  repo: string;
  tag: string;
  /** {version} and {target} stand for the version and the publisher's name of the system. */
  asset: string;
  /** The publisher's own checksum file, where there is one; {asset} stands for the download. */
  checksums?: string;
  bins: Record<string, string>;
  systems: Record<string, { target: string; sha256: string }>;
  /** The workflow that must have built the asset, by GitHub's signed attestation. */
  attested?: string;
};
type GitSource = { repo: string; tag: string; hash: string };
export type App = { version: string; url: string; sha256: string; team: string; app: string; bins?: Record<string, string> };
/** `cask` is the Brewfile's name for it, where that differs. */
type Seed = App & {
  ids: string[];
  formerly?: string[];
  cask?: string;
  from?: "nixpkgs" | { repo: string; asset: string };
};
type GithubRelease = {
  tag_name: string;
  published_at: string;
  draft: boolean;
  prerelease: boolean;
  assets: { name: string; digest: string | null }[];
};

const SEMVER = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** Semver where both are; otherwise number by number, as in 26.10.0.1. */
export function compareVersions(a: string, b: string): number {
  if (SEMVER.test(a) && SEMVER.test(b)) return Bun.semver.order(a, b);
  const numbers = (version: string) => (version.match(/\d+/g) ?? []).map(Number);
  const [left, right] = [numbers(a), numbers(b)];
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0);
    if (difference !== 0) return Math.sign(difference);
  }
  return 0;
}

/**
 * The version to move to, or undefined to stay. Without an exact `--version`
 * this is the highest version above the current one that is old enough. The
 * highest and not the latest by date: projects also publish fixes for old series.
 */
export function pick(published: Published[], current: string | undefined, choice: Choice, now: Date, minAgeDays = MIN_AGE_DAYS): Published | undefined {
  if (choice.version) {
    const exact = published.find((entry) => entry.version === choice.version);
    if (!exact) throw new Error(`version ${choice.version} was not published, or its source only offers the newest one`);
    return exact;
  }
  const newestAllowed = now.getTime() - (choice.now ? 0 : minAgeDays * DAY);
  return published
    .filter((entry) => Date.parse(entry.publishedAt) <= newestAllowed)
    .filter((entry) => current === undefined || compareVersions(entry.version, current) > 0)
    .sort((a, b) => compareVersions(b.version, a.version))[0];
}

/** Stable npm versions up to `latest`, so a backport or prerelease never wins. */
export function stableNpmVersions(time: Record<string, string>, latest: string, deprecated: Set<string>): Published[] {
  return Object.entries(time)
    .filter(([version]) => /^\d+\.\d+\.\d+$/.test(version) && !deprecated.has(version))
    .filter(([version]) => compareVersions(version, latest) <= 0)
    .map(([version, publishedAt]) => ({ version, publishedAt }));
}

const read = <T>(path: string) => JSON.parse(readFileSync(path, "utf8")) as T;
const write = (path: string, value: unknown) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
const untag = (tag: string) => tag.replace(/^v/, "");

/** The systems of flake.nix, with the names that npm uses for them. */
const NPM_SYSTEMS = {
  "aarch64-darwin": ["darwin", "arm64"],
  "aarch64-linux": ["linux", "arm64"],
  "x86_64-linux": ["linux", "x64"],
} as const;

/** The hash of all tarballs in one lock for each system, as nix/packages/npm-cli.nix downloads them. */
export const tarballsHashes = (deps: Pick<Deps, "run">, lockPath: string): Record<string, string> =>
  Object.fromEntries(Object.entries(NPM_SYSTEMS).map(([system, platform]) => [system, tarballsHash(deps, lockPath, platform)]));

function tarballsHash(deps: Pick<Deps, "run">, lockPath: string, platform: readonly [os: string, cpu: string]): string {
  const work = mkdtempSync(join(tmpdir(), "npm-tarballs-"));
  try {
    const folder = join(work, "tarballs");
    const script = join(import.meta.dir, "..", "nix", "packages", "npm-tarballs.mjs");
    deps.run([process.execPath, "--no-env-file", "--no-install", script, lockPath, folder, ...platform], work);
    const hash = deps.run(["nix", "--extra-experimental-features", "nix-command", "hash", "path", folder], work).trim();
    if (!/^sha256-[A-Za-z0-9+/]{43}=$/.test(hash)) throw new Error("nix did not report the hash of the tarballs");
    return hash;
  } finally {
    rmSync(work, { recursive: true });
  }
}

/** Throws unless the release's own workflow built this asset from this tag on a GitHub runner. */
function checkAttestation(deps: Deps, { repo, tag, sha256, attested }: { repo: string; tag: string; sha256: string; attested: string }, asset: string) {
  const work = mkdtempSync(join(tmpdir(), "attestation-"));
  try {
    deps.run(["gh", "release", "download", tag, "--repo", repo, "--pattern", asset], work);
    if (new Bun.CryptoHasher("sha256").update(readFileSync(join(work, asset))).digest("hex") !== sha256) {
      throw new Error(`${asset} does not match the SHA-256 of its release`);
    }
    deps.run(
      [
        ...["gh", "attestation", "verify", asset, "--repo", repo],
        ...["--signer-workflow", attested, "--source-ref", `refs/tags/${tag}`, "--deny-self-hosted-runners"],
      ],
      work,
    );
  } catch (error) {
    throw new Error(`${repo} ${tag} is not proven to come from ${attested}; nothing was changed`, { cause: error });
  } finally {
    rmSync(work, { recursive: true });
  }
}

function createSources(deps: Deps): Source[] {
  const json = async <T>(url: string) => JSON.parse(await deps.fetchText(url)) as T;
  const file = (name: string) => join(deps.packages, name);

  const githubReleases = async (repo: string) =>
    (await json<GithubRelease[]>(`https://api.github.com/repos/${repo}/releases?per_page=50`)).filter(
      (release) => !release.draft && !release.prerelease,
    );
  const releaseVersions = async (repo: string): Promise<Published[]> =>
    (await githubReleases(repo)).map((release) => ({ version: untag(release.tag_name), publishedAt: release.published_at }));
  const releaseOf = async (repo: string, version: string) =>
    (await githubReleases(repo)).find((release) => untag(release.tag_name) === version)!;
  /** Homebrew's API has no dates; the last change of the cask or formula file has one. */
  const lastChange = async (repo: string, path: string) => {
    const commits = await json<{ commit: { committer: { date: string } } }[]>(
      `https://api.github.com/repos/Homebrew/${repo}/commits?path=${encodeURIComponent(path)}&per_page=1`,
    );
    if (!commits[0]) throw new Error(`Homebrew/${repo} has no history for ${path}`);
    return commits[0].commit.committer.date;
  };

  const npmFolder = file("npm");
  const npm: Source = {
    minAgeDays: MIN_AGE_DAYS,
    current: () =>
      Object.fromEntries(
        readdirSync(npmFolder).map((name) => [name, read<{ version: string }>(join(npmFolder, name, "package.json")).version]),
      ),
    async published(name, choice) {
      const { dependencies } = read<{ dependencies: Record<string, string> }>(join(npmFolder, name, "package.json"));
      const registry = await json<{
        time: Record<string, string>;
        "dist-tags": { latest: string };
        versions: Record<string, { deprecated?: string }>;
      }>(`https://registry.npmjs.org/${Object.keys(dependencies)[0]!.replace("/", "%2f")}`);
      if (choice.version) {
        return Object.keys(registry.versions).map((version) => ({ version, publishedAt: registry.time[version]! }));
      }
      const deprecated = new Set(
        Object.entries(registry.versions).flatMap(([version, entry]) => (entry.deprecated ? [version] : [])),
      );
      return stableNpmVersions(registry.time, registry["dist-tags"].latest, deprecated);
    },
    async lock(name, { version, publishedAt }, choice) {
      const folder = join(npmFolder, name);
      const [manifestPath, lockPath] = [join(folder, "package.json"), join(folder, "package-lock.json")];
      const hashesPath = join(folder, "tarballs.json");
      const before = { manifest: readFileSync(manifestPath), lock: readFileSync(lockPath) };
      const manifest = read<{ dependencies: Record<string, string> }>(manifestPath);
      const packageName = Object.keys(manifest.dependencies)[0]!;
      write(manifestPath, { ...manifest, version, dependencies: { [packageName]: version } });
      // Dependencies follow the same age rule, also for `--version`. A chosen
      // version younger than that needs what was published together with it.
      const cutoff = Math.max(deps.now.getTime() - MIN_AGE_DAYS * DAY, Date.parse(publishedAt) + DAY / 24);
      try {
        deps.run(
          [
            "npm",
            "install",
            "--package-lock-only",
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
            // An empty user config keeps registry tokens and private registries
            // out of the public lock.
            "--userconfig=/dev/null",
            "--registry=https://registry.npmjs.org/",
            ...(choice.now ? [] : [`--before=${new Date(cutoff).toISOString()}`]),
          ],
          folder,
        );
        write(hashesPath, tarballsHashes(deps, lockPath));
      } catch (error) {
        writeFileSync(manifestPath, before.manifest);
        writeFileSync(lockPath, before.lock);
        throw new Error(`npm could not lock ${packageName}@${version}; nothing was changed`, { cause: error });
      }
    },
  };

  const releasesFile = file("releases.json");
  const releases: Source = {
    minAgeDays: MIN_AGE_DAYS,
    current: () => Object.fromEntries(Object.entries(read<Record<string, Release>>(releasesFile)).map(([name, { tag }]) => [name, untag(tag)])),
    published: (name) => releaseVersions(read<Record<string, Release>>(releasesFile)[name]!.repo),
    async lock(name, { version }) {
      const all = read<Record<string, Release>>(releasesFile);
      const entry = all[name]!;
      const release = await releaseOf(entry.repo, version);
      // Every system moves together; one missing download keeps the old version.
      const systems = await Promise.all(
        Object.entries(entry.systems).map(async ([system, { target }]) => {
          const assetName = entry.asset.replace("{version}", version).replace("{target}", target);
          const digest = release.assets.find((asset) => asset.name === assetName)?.digest;
          if (!digest?.startsWith("sha256:")) throw new Error(`${entry.repo} ${release.tag_name} has no SHA-256 for ${assetName}`);
          const sha256 = digest.slice("sha256:".length);
          if (entry.checksums) {
            const sums = `https://github.com/${entry.repo}/releases/download/${release.tag_name}/${entry.checksums.replace("{asset}", assetName)}`;
            const lines = (await deps.fetchText(sums)).split("\n").map((line) => line.trim().split(/\s+\*?/));
            if (!lines.some(([sum, file]) => sum === sha256 && file === assetName)) {
              throw new Error(`${sums} does not confirm the SHA-256 of ${assetName}`);
            }
          }
          if (entry.attested) checkAttestation(deps, { repo: entry.repo, tag: release.tag_name, sha256, attested: entry.attested }, assetName);
          return [system, { target, sha256 }] as const;
        }),
      );
      write(releasesFile, { ...all, [name]: { ...entry, tag: release.tag_name, systems: Object.fromEntries(systems) } });
    },
  };

  const gitFile = file("sources.json");
  const git: Source = {
    minAgeDays: MIN_AGE_DAYS,
    current: () => Object.fromEntries(Object.entries(read<Record<string, GitSource>>(gitFile)).map(([name, { tag }]) => [name, untag(tag)])),
    published: (name) => releaseVersions(read<Record<string, GitSource>>(gitFile)[name]!.repo),
    async lock(name, { version }) {
      const all = read<Record<string, GitSource>>(gitFile);
      const entry = all[name]!;
      const tag = (await releaseOf(entry.repo, version)).tag_name;
      const { hash } = JSON.parse(
        deps.run(["nix", "flake", "prefetch", "--json", `github:${entry.repo}/${tag}`], deps.packages),
      ) as { hash: string };
      write(gitFile, { ...all, [name]: { ...entry, tag, hash } });
    },
  };

  // HashiCorp publishes neither on GitHub nor with a digest in its API.
  const terraformFile = file("terraform.json");
  const HASHICORP = "https://api.releases.hashicorp.com/v1/releases/terraform";
  const TERRAFORM_SYSTEMS = {
    "aarch64-darwin": ["darwin", "arm64"],
    "aarch64-linux": ["linux", "arm64"],
    "x86_64-linux": ["linux", "amd64"],
  } as const;
  type HashicorpRelease = {
    version: string;
    timestamp_created: string;
    is_prerelease: boolean;
    builds: { os: string; arch: string; url: string }[];
    url_shasums: string;
  };
  const terraform: Source = {
    current: () => ({ terraform: read<{ version: string }>(terraformFile).version }),
    published: async () =>
      (await json<HashicorpRelease[]>(`${HASHICORP}?limit=20`))
        .filter((release) => !release.is_prerelease)
        .map((release) => ({ version: release.version, publishedAt: release.timestamp_created })),
    async lock(_, { version }) {
      const release = await json<HashicorpRelease>(`${HASHICORP}/${version}`);
      const sums = (await deps.fetchText(release.url_shasums)).split("\n").map((line) => line.split(/\s+/));
      const systems = Object.fromEntries(
        Object.entries(TERRAFORM_SYSTEMS).map(([system, [os, arch]]) => {
          const url = release.builds.find((build) => build.os === os && build.arch === arch)?.url;
          const sha256 = sums.find(([, name]) => name && url?.endsWith(`/${name}`))?.[0];
          if (!url || !/^[0-9a-f]{64}$/.test(sha256 ?? "")) throw new Error(`terraform ${version} has no SHA-256 for ${system}`);
          return [system, { url, sha256 }];
        }),
      );
      write(terraformFile, { version, systems });
    },
  };

  const appsFile = file("apps.json");
  type Cask = { version: string; url: string; sha256: string; ruby_source_path: string; artifacts: Record<string, unknown>[] };
  const cask = (name: string) => json<Cask>(`${BREW_API}/cask/${encodeURIComponent(name)}.json`);
  const apps: Source = {
    minAgeDays: APP_MIN_AGE_DAYS,
    current: () => Object.fromEntries(Object.entries(read<Record<string, App>>(appsFile)).map(([name, { version }]) => [name, version])),
    async published(name) {
      const { version, ruby_source_path } = await cask(name);
      return [{ version, publishedAt: await lastChange("homebrew-cask", ruby_source_path) }];
    },
    async lock(name, { version }) {
      const all = read<Record<string, App>>(appsFile);
      const found = await cask(name);
      if (found.version !== version) throw new Error(`${name} changed to ${found.version} while it was read; run this again`);
      write(appsFile, { ...all, [name]: { ...lockCask(name, found, all[name]!.app), team: all[name]!.team } });
    },
  };

  // The names start with `seed/`, because an app can be in apps.json as well.
  const seedsFile = file("seeds.json");
  const seedName = (name: string) => name.slice("seed/".length);
  const seeds: Source = {
    minAgeDays: APP_MIN_AGE_DAYS,
    current: () =>
      Object.fromEntries(
        Object.entries(read<Record<string, Seed>>(seedsFile))
          // Those move with `just update nixpkgs`.
          .filter(([, { from }]) => from !== "nixpkgs")
          .map(([name, { version }]) => [`seed/${name}`, version]),
      ),
    published(name) {
      const { from } = read<Record<string, Seed>>(seedsFile)[seedName(name)]!;
      return typeof from === "object" ? releaseVersions(from.repo) : apps.published(seedName(name), { now: false });
    },
    async lock(prefixed, { version }) {
      const name = seedName(prefixed);
      const all = read<Record<string, Seed>>(seedsFile);
      const before = all[name]!;
      const { from } = before;
      if (typeof from === "object") {
        const release = await releaseOf(from.repo, version);
        const digest = release.assets.find((asset) => asset.name === from.asset)?.digest;
        if (!digest?.startsWith("sha256:")) throw new Error(`${from.repo} ${release.tag_name} has no SHA-256 for ${from.asset}`);
        const url = `https://github.com/${from.repo}/releases/download/${release.tag_name}/${from.asset}`;
        write(seedsFile, { ...all, [name]: { ...before, version, url, sha256: digest.slice("sha256:".length) } });
        return;
      }
      const found = await cask(name);
      if (found.version !== version) throw new Error(`${name} changed to ${found.version} while it was read; run this again`);
      const next = lockCask(name, found);
      if (next.app !== before.app) {
        throw new Error(
          `${name} now installs ${next.app}, not ${before.app}. Verify it is the same app, set app to ${next.app}, and add ${before.app} to formerly in seeds.json before retrying`,
        );
      }
      const updated = { ...before, ...next };
      if (!("bins" in next)) delete updated.bins;
      write(seedsFile, { ...all, [name]: updated });
    },
  };

  return [npm, releases, git, terraform, apps, seeds];
}

/** What apps.nix needs from a cask, or an error when Nix cannot pin it. */
export function lockCask(
  name: string,
  cask: { version: string; url: string; sha256: string; artifacts: Record<string, unknown>[] },
  /** For a cask that is an installer package: the app in it, which the cask does not name. */
  packagedApp?: string,
): Omit<App, "team"> {
  if (!/^[0-9a-f]{64}$/.test(cask.sha256)) throw new Error(`${name} has no checksum, so it has to stay in the Brewfile`);
  if (!cask.url.startsWith("https://")) throw new Error(`${name} is not downloaded over https`);
  const names = cask.artifacts.flatMap((artifact) => (Array.isArray(artifact.app) ? [artifact.app[0] as unknown] : []));
  if (packagedApp && names.length === 0 && cask.artifacts.filter((artifact) => Array.isArray(artifact.pkg)).length === 1) {
    names.push(packagedApp);
  }
  const [app] = names;
  if (names.length !== 1 || typeof app !== "string" || !/^[\w .+-]+\.app$/.test(app)) {
    throw new Error(`${name} does not install exactly one app, so it has to stay in the Brewfile`);
  }
  // `$APPDIR/X.app/Contents/MacOS/tool`, optionally under another name.
  const inApp = `$APPDIR/${app}/`;
  const bins = Object.fromEntries(
    cask.artifacts.flatMap((artifact) => {
      if (!Array.isArray(artifact.binary)) return [];
      const [path, options] = artifact.binary as [unknown, { target?: string }?];
      if (typeof path !== "string" || !path.startsWith(inApp)) return [];
      // Docker Desktop makes its links in /usr/local/bin itself.
      if (options?.target?.startsWith("/")) return [];
      const bin = options?.target ?? path.split("/").at(-1)!;
      if (!/^[\w.-]+$/.test(bin) || !/^[\w ./+-]+$/.test(path.slice(inApp.length))) {
        throw new Error(`${name} has an unexpected command: ${bin.slice(0, 40)}`);
      }
      return [[bin, path.slice(inApp.length)]];
    }),
  );
  return {
    version: cask.version,
    url: cask.url,
    sha256: cask.sha256,
    app,
    ...(Object.keys(bins).length > 0 ? { bins } : {}),
  };
}

/** The flake inputs that `nix flake update` can move by name. */
export function flakeInputs(lock: string): string[] {
  const { nodes, root } = JSON.parse(lock) as { nodes: Record<string, { inputs?: Record<string, unknown> }>; root: string };
  return Object.keys(nodes[root]?.inputs ?? {});
}

export type Outdated = { name: string; current: string; ready?: string; newest?: string; error?: string };

export function createBumper(deps: Deps) {
  const sources = createSources(deps);
  const current = () => Object.assign({}, ...sources.map((source) => source.current())) as Record<string, string>;

  return {
    current,
    apps: () => Object.keys(read<Record<string, App>>(join(deps.packages, "apps.json"))),

    /** Moves one entry and returns its version afterwards. */
    async bump(name: string, choice: Choice): Promise<string> {
      const source = sources.find((entry) => name in entry.current());
      if (!source) throw new Error(`${name} is not pinned in nix/packages; nixpkgs tools move with \`just update nixpkgs\``);
      const before = source.current()[name]!;
      const target = pick(await source.published(name, choice), before, choice, deps.now, source.minAgeDays);
      if (!target) return before;
      await source.lock(name, target, choice);
      return target.version;
    },

    /** Pins a cask that is not in apps.json yet. */
    async addApp(name: string, team: string, packagedApp?: string): Promise<string> {
      if (!/^[A-Z0-9]{10}$/.test(team)) throw new Error("--team needs the 10-character ID from `codesign -dv <app>`");
      if (name in current()) throw new Error(`${name} is already pinned; change its team in nix/packages/apps.json by hand`);
      const found = JSON.parse(await deps.fetchText(`${BREW_API}/cask/${encodeURIComponent(name)}.json`)) as Parameters<typeof lockCask>[1];
      const path = join(deps.packages, "apps.json");
      write(path, { ...read<Record<string, App>>(path), [name]: { ...lockCask(name, found, packagedApp), team } });
      return found.version;
    },

    /** Entries with a newer version: `ready` passes the age rule, `newest` needs `--now`. */
    async outdated(): Promise<Outdated[]> {
      const checks = sources.flatMap((source) =>
        Object.entries(source.current()).map(async ([name, version]): Promise<Outdated> => {
          try {
            const published = await source.published(name, { now: false });
            return {
              name,
              current: version,
              ready: pick(published, version, { now: false }, deps.now, source.minAgeDays)?.version,
              newest: pick(published, version, { now: true }, deps.now)?.version,
            };
          } catch (error) {
            return { name, current: version, error: error instanceof Error ? error.message : String(error) };
          }
        }),
      );
      return (await Promise.all(checks)).filter((entry) => entry.newest ?? entry.error).sort((a, b) => a.name.localeCompare(b.name));
    },
  };
}

const realDeps = (): Deps => ({
  packages: join(import.meta.dir, "..", "nix", "packages"),
  async fetchText(url) {
    // CI runners share an address, and GitHub allows it few requests without a token.
    const token = url.startsWith("https://api.github.com/") ? process.env.GITHUB_TOKEN : undefined;
    const response = await fetch(url, token ? { headers: { Authorization: `Bearer ${token}` } } : {});
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response.text();
  },
  run(command, cwd) {
    const result = Bun.spawnSync(command, { cwd, stderr: "inherit" });
    if (result.exitCode !== 0) throw new Error(`${command.slice(0, 3).join(" ")} failed with exit code ${result.exitCode}`);
    return result.stdout.toString();
  },
  now: new Date(),
});

async function main(args: string[]) {
  const [name, ...flags] = args;
  const deps = realDeps();
  const bumper = createBumper(deps);
  const flake = join(deps.packages, "..", "..");
  const updateInputs = (...inputs: string[]) =>
    deps.run(["nix", "--extra-experimental-features", "nix-command flakes", "flake", "update", ...inputs], flake);
  if (!name) {
    updateInputs();
    const entries = await bumper.outdated();
    for (const { name: tool, current, ready, error } of entries) {
      try {
        if (error) throw new Error(error);
        if (ready) console.log(`${tool} ${current} -> ${await bumper.bump(tool, { now: false })}`);
      } catch (failure) {
        // One vendor that is down must not hold back the others.
        console.error(`[fail] ${tool}: ${failure instanceof Error ? failure.message : String(failure)}`);
        process.exitCode = 1;
      }
    }
    return;
  }
  if (flakeInputs(readFileSync(join(flake, "flake.lock"), "utf8")).includes(name)) {
    if (flags.length > 0) throw new Error(`${name} is a flake input; it takes no options`);
    updateInputs(name);
    return;
  }
  if (name.startsWith("-")) throw new Error(`name one tool or app before ${name}`);
  if (name === "list") {
    for (const [tool, version] of Object.entries(bumper.current()).sort()) console.log(`${tool} ${version}`);
    return;
  }
  if (name === "apps") {
    for (const app of bumper.apps()) console.log(app);
    return;
  }
  if (name === "seeds") {
    for (const [seed, before] of Object.entries(bumper.current()).filter(([entry]) => entry.startsWith("seed/"))) {
      try {
        const after = await bumper.bump(seed, { now: false });
        console.log(before === after ? `${seed} stays at ${before}` : `${seed} ${before} -> ${after}`);
      } catch (error) {
        console.error(`[fail] ${seed}: ${error instanceof Error ? error.message : String(error)}`);
        process.exitCode = 1;
      }
    }
    return;
  }
  if (name === "outdated") {
    const entries = await bumper.outdated();
    for (const { name: tool, current, ready, newest, error } of entries) {
      if (error) console.error(`[fail] ${tool}: ${error}`);
      else if (ready) console.log(`${tool} ${current} -> ${ready}${newest === ready ? "" : ` (--now: ${newest})`}`);
      else console.log(`${tool} ${current} (${newest} was published too recently; --now takes it)`);
    }
    if (entries.length === 0) console.log("everything in nix/packages is at its newest version");
    if (entries.some((entry) => entry.error)) process.exitCode = 1;
    return;
  }
  const value = (flag: string) => {
    const index = flags.indexOf(flag);
    if (index < 0) return undefined;
    if (!flags[index + 1]) throw new Error(`${flag} needs a value`);
    return flags[index + 1];
  };
  const team = value("--team");
  if (team) {
    console.log(`${name} ${await bumper.addApp(name, team, value("--app"))} added to apps.json; list it in nix/apps.nix`);
    return;
  }
  const before = bumper.current()[name];
  const after = await bumper.bump(name, { now: flags.includes("--now"), version: value("--version") });
  console.log(before === after ? `${name} stays at ${before}` : `${name} ${before} -> ${after}`);
}

if (import.meta.main) {
  await main(process.argv.slice(2)).catch((error: Error) => {
    console.error(`[fail] ${error.message}`);
    process.exit(1);
  });
}
