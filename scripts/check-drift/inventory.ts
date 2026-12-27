// Tools, apps, and login agents that are on this Mac but not in the config.
import { type Finding, type Host, type Kind, message } from "./host";

/** What one source of the config installs. */
export type Packages = {
  tap: Set<string>;
  brew: Set<string>;
  cask: Set<string>;
  masIds: Set<string>;
  masNames: Set<string>;
  /** Bundles that something other than Homebrew and the App Store puts in /Applications. */
  apps: Set<string>;
};
export type Declared = {
  /** Homebrew, apps, and login agents. Linux has none of them. */
  macos?: {
    /** One entry per source, such as the Brewfile. A new source needs only a reader. */
    packages: Packages[];
    /** launchd labels of the services Nix runs. */
    agents: string[];
  };
  /** Tools that .config/mise/config.toml in the config names. */
  mise: string[];
};

const lines = (text: string) => text.split("\n").filter((line) => line.trim() !== "");
/** `stablyai/orca/orca` and `orca` are the same package. */
const shortName = (name: string) => name.split("/").at(-1) ?? name;

export function parseBrewfile(text: string): Packages {
  const names = (type: string) =>
    [...text.matchAll(new RegExp(`^${type} "([^"]+)"`, "gm"))].map(([, name]) => name ?? "");
  const packages = [...names("brew"), ...names("cask")];
  return {
    tap: new Set([
      ...names("tap"),
      ...packages.filter((name) => name.includes("/")).map((name) => name.replace(/\/[^/]+$/, "")),
    ]),
    brew: new Set(names("brew").map(shortName)),
    cask: new Set(names("cask").map(shortName)),
    masIds: new Set([...text.matchAll(/^mas .*\bid: (\d+)/gm)].map(([, id]) => id ?? "")),
    masNames: new Set(names("mas")),
    apps: new Set(),
  };
}

function merge(sources: Packages[]): Packages {
  const all = (key: keyof Packages) => new Set(sources.flatMap((source) => [...source[key]]));
  return {
    tap: all("tap"),
    brew: all("brew"),
    cask: all("cask"),
    masIds: all("masIds"),
    masNames: all("masNames"),
    apps: all("apps"),
  };
}

const unmanaged = (kind: Kind, name: string, text = `${kind}: ${name}`): Finding => ({
  area: "not in the config",
  state: "drift",
  text,
  item: { kind, name },
});

/** Runs one part of the check. A part that fails is reported, and the others still run. */
async function part(what: string, look: () => Promise<Finding[]>): Promise<Finding[]> {
  try {
    return await look();
  } catch (error) {
    return [{ area: "not in the config", state: "unknown", text: `could not check ${what}: ${message(error)}` }];
  }
}

async function output(host: Host, command: string[]): Promise<string> {
  const result = await host.run(command);
  if (!result.ok) throw new Error(result.error);
  return result.stdout;
}

type Cask = { token: string; artifacts: unknown };

/**
 * Whether an installed cask brought this app or service. Its artifacts name what
 * it installs, stops, and removes, also for a .pkg or an app that was renamed.
 * The cask itself is compared with the Brewfile, so its parts are not repeated.
 */
function broughtByCask(casks: Cask[]): (name: string) => boolean {
  const artifacts = JSON.stringify(casks.map((cask) => cask.artifacts));
  return (name) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(?<![\\w.-])${escaped}(?![\\w-])`).test(artifacts);
  };
}

type MasApp = { id: string; name: string };

const masApps = (list: string): MasApp[] =>
  lines(list).flatMap((line) => {
    const match = line.match(/^\s*(\d+)\s+(.+?)\s*(?:\([^()]*\))?\s*$/);
    return match?.[1] && match[2] ? [{ id: match[1], name: match[2] }] : [];
  });

async function apps(host: Host, packages: Packages, casks: Cask[], store: MasApp[]): Promise<Finding[]> {
  const fromCask = broughtByCask(casks);
  const fromStore = new Set([...packages.masNames, ...store.map(({ name }) => name)]);
  const found = ["/Applications", `${host.home}/Applications`].flatMap((folder) =>
    host
      .list(folder)
      .filter((name) => name.endsWith(".app"))
      .map((name) => ({ name, path: `${folder}/${name}` })),
  );
  const findings = await Promise.all(
    found.map(async ({ name, path }) => {
      if (packages.apps.has(name) || fromCask(name)) return [];
      if (host.exists(`${path}/Contents/_MASReceipt`) && fromStore.has(name.replace(/\.app$/, ""))) return [];
      const id = await host.run([
        "/usr/bin/plutil",
        "-extract",
        "CFBundleIdentifier",
        "raw",
        `${path}/Contents/Info.plist`,
      ]);
      if (id.ok && (id.stdout.startsWith("com.apple.") || fromCask(id.stdout.trim()))) return [];
      // A .pkg can bring more apps than its cask names; macOS knows which .pkg it was.
      const owner = await host.run(["/usr/sbin/pkgutil", "--file-info", path]);
      const receipts = [...owner.stdout.matchAll(/^pkgid: (.+)$/gm)].map(([, name]) => name ?? "");
      if (receipts.some(fromCask)) return [];
      return [unmanaged("app", name, `app: ${path}`)];
    }),
  );
  return findings.flat();
}

function agents(host: Host, packages: Packages, casks: Cask[], declared: string[]): Finding[] {
  const known = new Set(declared);
  const fromCask = broughtByCask(casks);
  return [`${host.home}/Library/LaunchAgents`, "/Library/LaunchAgents", "/Library/LaunchDaemons"].flatMap((folder) =>
    host
      .list(folder)
      .filter((file) => file.endsWith(".plist"))
      .map((file) => file.replace(/\.plist$/, ""))
      .filter((label) => !known.has(label) && !fromCask(label))
      .filter((label) => !packages.brew.has(label.match(/^(?:homebrew\.mxcl|sh\.brew)\.(.+)$/)?.[1] ?? ""))
      .map((label) => unmanaged("agent", label, `login agent: ${folder}/${label}.plist`)),
  );
}

async function npm(host: Host): Promise<Finding[]> {
  const prefix = (await output(host, ["npm", "prefix", "-g"])).trim();
  // npm itself comes with Node.
  const own = new Set(["npm", "corepack"]);
  return [...new Set([prefix, "/opt/homebrew"])].flatMap((folder) => {
    const modules = `${folder}/lib/node_modules`;
    return host
      .list(modules)
      .flatMap((name) =>
        name.startsWith("@") ? host.list(`${modules}/${name}`).map((child) => `${name}/${child}`) : [name],
      )
      .filter((name) => !name.startsWith(".") && !own.has(name))
      .map((name) => unmanaged("npm", name));
  });
}

type MiseVersion = { version: string; source?: { path?: string } };
type MiseTools = Record<string, MiseVersion[]>;

const PIN_FILES: Record<string, string | undefined> = {
  ".ruby-version": "ruby",
  ".node-version": "node",
  ".nvmrc": "node",
  ".python-version": "python",
  ".tool-versions": undefined, // names the tool on each line
};
const MISE_NAMES: Record<string, string> = { nodejs: "node", golang: "go" };

/** What the clones in ~/ghq pin, as `tool@version`. The version may be only its start, like 24. */
async function pins(host: Host): Promise<string[]> {
  const root = `${host.home}/ghq`;
  if (!host.exists(root)) return [];
  const names = Object.keys(PIN_FILES).flatMap((name, index) => [...(index === 0 ? [] : ["-o"]), "-name", name]);
  const skip = ["(", "-name", "node_modules", "-o", "-name", ".git", ")", "-prune"];
  const files = lines(
    await output(host, ["/usr/bin/find", root, "-maxdepth", "7", ...skip, "-o", "-type", "f", "(", ...names, ")", "-print"]),
  );
  return files.flatMap((path) => {
    const only = PIN_FILES[path.split("/").at(-1) ?? ""];
    return lines(host.readFile(path) ?? "").flatMap((line) => {
      const words = (line.split("#")[0] ?? "").trim().split(/\s+/).filter(Boolean);
      const [tool, versions] = only === undefined ? [words[0], words.slice(1)] : [only, words.slice(0, 1)];
      return versions.map((version) => `${MISE_NAMES[tool ?? ""] ?? tool}@${version.replace(/^v(?=\d)/, "")}`);
    });
  });
}

/**
 * Tools no project asks for. mise lists as "prunable" what no project asks for that
 * it was used in. It does not know the others, so their files are read here.
 */
async function mise(host: Host, declared: string[]): Promise<Finding[]> {
  const list = async (flag: string): Promise<MiseTools> =>
    JSON.parse(await output(host, ["mise", "--cd", "/", "ls", "--json", flag])) as MiseTools;
  const [installed, prunable, pinned] = await Promise.all([list("--installed"), list("--prunable"), pins(host)]);
  const leftover = new Set(
    Object.entries(prunable).flatMap(([tool, versions]) => versions.map(({ version }) => `${tool}@${version}`)),
  );
  // mise runs the newest installed version that a pin like 24 allows.
  for (const pin of pinned) {
    const allowed = Object.entries(installed)
      .flatMap(([tool, versions]) => versions.map(({ version }) => `${tool}@${version}`))
      .filter((version) => version === pin || version.startsWith(`${pin}.`))
      .sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
    leftover.delete(allowed.at(-1) ?? "");
  }
  const isGlobal = (version: MiseVersion) => version.source?.path?.startsWith(`${host.home}/.config/mise/`) ?? false;
  return Object.entries(installed)
    .filter(([tool]) => !declared.includes(tool))
    .flatMap(([tool, versions]) => {
      const unasked = versions.filter((version) => leftover.has(`${tool}@${version.version}`) || isGlobal(version));
      const text = `mise: ${tool} ${unasked.map(({ version }) => version).join(", ")}`;
      return unasked.length === 0 ? [] : [unmanaged("mise", tool, text)];
    });
}

function cargo(host: Host): Finding[] {
  const file = host.readFile(`${host.home}/.cargo/.crates2.json`);
  if (file === undefined) return [];
  const { installs } = JSON.parse(file) as { installs?: Record<string, unknown> };
  return Object.keys(installs ?? {}).map((install) => {
    const [name = install, version = ""] = install.split(" ");
    return unmanaged("cargo", name, `cargo: ${name} ${version}`);
  });
}

async function uv(host: Host): Promise<Finding[]> {
  return lines(await output(host, ["uv", "tool", "list"]))
    .filter((line) => !line.startsWith("-") && !line.startsWith("No tools"))
    .map((line) => unmanaged("uv", line.split(" ")[0] ?? line, `uv: ${line.trim()}`));
}

async function macosItems(host: Host, declared: NonNullable<Declared["macos"]>): Promise<Finding[]> {
  const packages = merge(declared.packages);
  const caskList = output(host, ["brew", "info", "--json=v2", "--installed", "--cask"]).then(
    (json) => (JSON.parse(json) as { casks: Cask[] }).casks,
  );
  const storeList = output(host, ["mas", "list"]).then(masApps);
  const notIn = (set: Set<string>, type: string) => (name: string) =>
    set.has(shortName(name)) || set.has(name) ? [] : [unmanaged("brew", name, `${type}: ${name}`)];

  const findings = await Promise.all([
    part("Homebrew formulae", async () =>
      lines(await output(host, ["brew", "leaves", "--installed-on-request"])).flatMap(notIn(packages.brew, "formula")),
    ),
    part("Homebrew casks", async () => (await caskList).flatMap(({ token }) => notIn(packages.cask, "cask")(token))),
    part("Homebrew taps", async () =>
      lines(await output(host, ["brew", "tap"]))
        .filter((name) => !name.startsWith("homebrew/"))
        .flatMap(notIn(packages.tap, "tap")),
    ),
    part("App Store apps", async () =>
      (await storeList)
        .filter(({ id }) => !packages.masIds.has(id))
        .map(({ id, name }) => unmanaged("brew", id, `App Store: ${name} (${id})`)),
    ),
    part("apps", async () => apps(host, packages, await caskList, await storeList)),
    part("login agents", async () => agents(host, packages, await caskList, declared.agents)),
  ]);
  return findings.flat();
}

export async function unmanagedItems(host: Host, declared: Declared): Promise<Finding[]> {
  const findings = await Promise.all([
    declared.macos ? macosItems(host, declared.macos) : [],
    part("npm packages", () => npm(host)),
    part("mise tools", () => mise(host, declared.mise)),
    part("cargo packages", async () => cargo(host)),
    part("uv tools", () => uv(host)),
  ]);
  return findings.flat();
}
