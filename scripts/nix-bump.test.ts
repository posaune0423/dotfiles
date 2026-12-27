import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compareVersions, createBumper, flakeInputs, lockCask, pick, stableNpmVersions } from "./nix-bump";

const now = new Date("2026-12-25T00:00:00Z");
const OLD = "2026-12-01T00:00:00Z";
const YOUNG = "2026-12-24T12:00:00Z";
const published = [
  { version: "1.0.0", publishedAt: OLD },
  { version: "1.1.0", publishedAt: "2026-12-20T00:00:00Z" },
  { version: "1.2.0", publishedAt: YOUNG },
];

describe("pick", () => {
  test("waits until a version is old enough", () => {
    expect(pick(published, "1.0.0", { now: false }, now)?.version).toBe("1.1.0");
  });

  test("--now takes a version published today", () => {
    expect(pick(published, "1.0.0", { now: true }, now)?.version).toBe("1.2.0");
  });

  test("--version takes exactly that version, also a lower one, and rejects an unknown one", () => {
    expect(pick(published, "1.1.0", { now: false, version: "1.0.0" }, now)?.version).toBe("1.0.0");
    expect(() => pick(published, "1.1.0", { now: false, version: "9.9.9" }, now)).toThrow("was not published");
  });

  test("stays when everything newer is too young", () => {
    expect(pick(published, "1.1.0", { now: false }, now)).toBeUndefined();
  });

  test("never takes a lower version, also when it was published later", () => {
    const withBackport = [
      { version: "2.0.1", publishedAt: OLD },
      { version: "1.4.9", publishedAt: "2026-12-20T00:00:00Z" },
    ];
    expect(pick(withBackport, "2.0.0", { now: false }, now)?.version).toBe("2.0.1");
    expect(pick(withBackport, "2.0.1", { now: true }, now)).toBeUndefined();
  });
});

test("compares versions by number, whatever their shape", () => {
  expect(compareVersions("1.10.0", "1.9.0")).toBe(1);
  expect(compareVersions("26.10.0", "26.10.0.1")).toBe(-1);
  expect(compareVersions("1.4.0,2612a", "1.4.0,2612a")).toBe(0);
  expect(compareVersions("1.2.0-beta.1", "1.2.0")).toBe(-1);
});

test("ignores prereleases, deprecated versions, and versions above latest", () => {
  const time = {
    created: OLD,
    "1.0.0": OLD,
    "1.1.0": OLD,
    "1.2.0-beta.1": OLD,
    "2.0.0": OLD,
  };
  const versions = stableNpmVersions(time, "1.1.0", new Set(["1.0.0"])).map((entry) => entry.version);
  expect(versions).toEqual(["1.1.0"]);
});

describe("lockCask", () => {
  const cask = {
    version: "2.0.0",
    url: "https://example.com/tool.dmg",
    sha256: "a".repeat(64),
    artifacts: [
      { app: ["Tool.app"] },
      { binary: ["$APPDIR/Tool.app/Contents/MacOS/tool-cli", { target: "tool" }] },
      { zap: [{ trash: "~/Library/Tool" }] },
    ],
  };

  test("takes the app and the commands inside it", () => {
    expect(lockCask("tool", cask)).toEqual({
      version: "2.0.0",
      url: "https://example.com/tool.dmg",
      sha256: "a".repeat(64),
      app: "Tool.app",
      bins: { tool: "Contents/MacOS/tool-cli" },
    });
  });

  test("leaves out links that an app makes outside its own command folder", () => {
    const link = { binary: ["$APPDIR/Tool.app/Contents/x", { target: "/usr/local/bin/x" }] };
    expect(lockCask("tool", { ...cask, artifacts: [{ app: ["Tool.app"] }, link] })).not.toHaveProperty("bins");
  });

  test("rejects what Nix cannot pin or must not put into a build script", () => {
    expect(() => lockCask("tool", { ...cask, sha256: "no_check" })).toThrow("no checksum");
    expect(() => lockCask("tool", { ...cask, url: "http://example.com/tool.dmg" })).toThrow("https");
    expect(() => lockCask("tool", { ...cask, artifacts: [{ pkg: ["Tool.pkg"] }] })).toThrow("exactly one app");
    expect(() => lockCask("tool", { ...cask, artifacts: [{ app: ["$(id).app"] }] })).toThrow("exactly one app");
    const command = { binary: ["$APPDIR/Tool.app/x", { target: "a;b" }] };
    expect(() => lockCask("tool", { ...cask, artifacts: [{ app: ["Tool.app"] }, command] })).toThrow("unexpected command");
  });
});

describe("bumping", () => {
  let packages: string;
  let commands: string[][];
  let pages: Record<string, unknown>;

  const put = (path: string, value: unknown) => writeFileSync(join(packages, path), JSON.stringify(value));
  const get = (path: string) => JSON.parse(readFileSync(join(packages, path), "utf8"));
  const HASH = `sha256-${"A".repeat(43)}=`;
  const bumper = (run: (command: string[], cwd: string) => string = () => HASH) =>
    createBumper({
      packages,
      now,
      async fetchText(url) {
        const page = Object.entries(pages).find(([key]) => url.includes(key));
        if (!page) throw new Error(`unexpected request: ${url}`);
        return typeof page[1] === "string" ? page[1] : JSON.stringify(page[1]);
      },
      run(command, cwd) {
        commands.push(command);
        return run(command, cwd);
      },
    });
  const release = (tag: string, at: string, digest: string | null = `sha256:${"b".repeat(64)}`) => ({
    tag_name: tag,
    published_at: at,
    draft: false,
    prerelease: false,
    assets: ["mac", "linux"].map((target) => ({ name: `tool_${tag.slice(1)}_${target}.zip`, digest })),
  });

  beforeEach(() => {
    packages = mkdtempSync(join(tmpdir(), "nix-bump-"));
    commands = [];
    mkdirSync(join(packages, "npm", "web"), { recursive: true });
    put("npm/web/package.json", { name: "web", version: "1.0.0", dependencies: { "@acme/web": "1.0.0" } });
    put("npm/web/package-lock.json", { old: true });
    put("releases.json", {
      tool: {
        repo: "acme/tool",
        tag: "v1.0.0",
        asset: "tool_{version}_{target}.zip",
        checksums: "sums.txt",
        bins: { tool: "tool" },
        systems: { "aarch64-darwin": { target: "mac", sha256: "0" }, "x86_64-linux": { target: "linux", sha256: "0" } },
      },
    });
    put("sources.json", { built: { repo: "acme/built", tag: "v1.0.0", hash: "sha256-old" } });
    put("terraform.json", { version: "1.0.0", systems: {} });
    put("apps.json", {
      app: { version: "1.0.0", url: "https://example.com/1.dmg", sha256: "0", app: "App.app", team: "ABCDE12345" },
    });
    const seed = { version: "1.0.0", url: "https://example.com/1.dmg", sha256: "0", app: "App.app", team: "ABCDE12345", ids: ["app"] };
    put("seeds.json", {
      app: { ...seed, cask: "app-in-brewfile", bins: { old: "Contents/MacOS/old" } },
      hub: { ...seed, from: { repo: "acme/tool", asset: "tool_1.2.0_mac.zip" } },
      browser: { app: "Browser.app", team: "ABCDE12345", ids: ["browser"], from: "nixpkgs" },
    });
    pages = {
      "registry.npmjs.org/@acme%2fweb": {
        time: { "1.0.0": OLD, "1.1.0": "2026-12-20T00:00:00Z", "1.2.0": YOUNG },
        "dist-tags": { latest: "1.2.0" },
        versions: { "1.0.0": {}, "1.1.0": {}, "1.2.0": {} },
      },
      "repos/acme/tool/releases": [release("v1.2.0", YOUNG), release("v0.9.9", "2026-12-21T00:00:00Z"), release("v1.1.0", OLD)],
      "acme/tool/releases/download/v1.1.0/sums.txt": ["mac", "linux"]
        .map((target) => `${"b".repeat(64)} *tool_1.1.0_${target}.zip\n`)
        .join(""),
      "repos/acme/built/releases": [release("v1.1.0", OLD)],
      "cask/app.json": {
        version: "2.0.0",
        url: "https://example.com/2.dmg",
        sha256: "c".repeat(64),
        ruby_source_path: "Casks/a/app.rb",
        artifacts: [{ app: ["App.app"] }],
      },
      "releases/terraform?limit": [
        { version: "1.2.0-rc1", timestamp_created: OLD, is_prerelease: true },
        { version: "1.1.0", timestamp_created: OLD, is_prerelease: false },
      ],
      "releases/terraform/1.1.0": {
        builds: [
          { os: "linux", arch: "arm64", url: "https://example.com/terraform_1.1.0_linux_arm64.zip" },
          { os: "linux", arch: "amd64", url: "https://example.com/terraform_1.1.0_linux_amd64.zip" },
          { os: "darwin", arch: "arm64", url: "https://example.com/terraform_1.1.0_darwin_arm64.zip" },
        ],
        url_shasums: "https://example.com/terraform_1.1.0_SHA256SUMS",
      },
      terraform_1: `${"d".repeat(64)}  terraform_1.1.0_linux_arm64.zip\n${"e".repeat(64)}  terraform_1.1.0_darwin_arm64.zip\n${"f".repeat(64)}  terraform_1.1.0_linux_amd64.zip\n`,
      "homebrew-cask/commits": [{ commit: { committer: { date: OLD } } }],
    };
  });
  afterEach(() => rmSync(packages, { recursive: true }));

  const before = () => commands[0]!.find((argument) => argument.startsWith("--before="));

  test("npm: moves the version and gives dependencies the same age rule", async () => {
    expect(await bumper().bump("web", { now: false })).toBe("1.1.0");
    expect(get("npm/web/package.json")).toMatchObject({ version: "1.1.0", dependencies: { "@acme/web": "1.1.0" } });
    expect(commands[0]).toContain("--ignore-scripts");
    expect(before()).toBe("--before=2026-12-22T00:00:00.000Z");
    expect(get("npm/web/tarballs.json")).toEqual({ "aarch64-darwin": HASH, "aarch64-linux": HASH, "x86_64-linux": HASH });
    const platforms = commands.filter((command) => command.some((argument) => argument.endsWith("npm-tarballs.mjs"))).map((command) => command.slice(-2));
    expect(platforms).toEqual([["darwin", "arm64"], ["linux", "arm64"], ["linux", "x64"]]);
  });

  test("npm: a tarball that does not match the lock changes nothing", async () => {
    const failing = bumper((command) => {
      if (command.some((argument) => argument.endsWith("npm-tarballs.mjs"))) throw new Error("wrong content");
      return "";
    });
    await expect(failing.bump("web", { now: false })).rejects.toThrow("nothing was changed");
    expect(get("npm/web/package.json").version).toBe("1.0.0");
    expect(existsSync(join(packages, "npm/web/tarballs.json"))).toBe(false);
  });

  test("terraform: takes the checksum of the build for each system", async () => {
    expect(await bumper().bump("terraform", { now: false })).toBe("1.1.0");
    expect(get("terraform.json")).toEqual({
      version: "1.1.0",
      systems: {
        "aarch64-darwin": { url: "https://example.com/terraform_1.1.0_darwin_arm64.zip", sha256: "e".repeat(64) },
        "aarch64-linux": { url: "https://example.com/terraform_1.1.0_linux_arm64.zip", sha256: "d".repeat(64) },
        "x86_64-linux": { url: "https://example.com/terraform_1.1.0_linux_amd64.zip", sha256: "f".repeat(64) },
      },
    });
  });

  test("npm: --now lifts the age rule, --version keeps it for dependencies", async () => {
    expect(await bumper().bump("web", { now: true })).toBe("1.2.0");
    expect(before()).toBeUndefined();
    commands = [];
    expect(await bumper().bump("web", { now: false, version: "1.0.0" })).toBe("1.0.0");
    expect(before()).toBe("--before=2026-12-22T00:00:00.000Z");
    commands = [];
    await bumper().bump("web", { now: false, version: "1.2.0" });
    expect(before()).toBe("--before=2026-12-24T13:00:00.000Z");
  });

  test("npm: a failed lock changes nothing", async () => {
    const failing = bumper(() => {
      writeFileSync(join(packages, "npm/web/package-lock.json"), "half written");
      throw new Error("npm failed");
    });
    await expect(failing.bump("web", { now: false })).rejects.toThrow("nothing was changed");
    expect(get("npm/web/package.json").version).toBe("1.0.0");
    expect(get("npm/web/package-lock.json")).toEqual({ old: true });
  });

  test("release: takes the digest of the matching asset for every system", async () => {
    expect(await bumper().bump("tool", { now: false })).toBe("1.1.0");
    expect(get("releases.json").tool).toMatchObject({
      tag: "v1.1.0",
      bins: { tool: "tool" },
      systems: {
        "aarch64-darwin": { target: "mac", sha256: "b".repeat(64) },
        "x86_64-linux": { target: "linux", sha256: "b".repeat(64) },
      },
    });
  });

  test("release: refuses a version that one system lacks, or that the publisher's checksums do not confirm", async () => {
    const sums = "acme/tool/releases/download/v1.1.0/sums.txt";
    pages[sums] = `${"b".repeat(64)}  tool_1.1.0_mac.zip\n${"c".repeat(64)}  tool_1.1.0_linux.zip\n`;
    await expect(bumper().bump("tool", { now: false })).rejects.toThrow("does not confirm the SHA-256 of tool_1.1.0_linux.zip");
    const macOnly = release("v1.1.0", OLD);
    pages["repos/acme/tool/releases"] = [{ ...macOnly, assets: macOnly.assets.slice(0, 1) }];
    await expect(bumper().bump("tool", { now: false })).rejects.toThrow("no SHA-256 for tool_1.1.0_linux.zip");
    expect(get("releases.json").tool.tag).toBe("v1.0.0");
  });

  test("release: refuses an asset without a digest", async () => {
    pages["repos/acme/tool/releases"] = [release("v1.1.0", OLD, null)];
    await expect(bumper().bump("tool", { now: false })).rejects.toThrow("no SHA-256");
    expect(get("releases.json").tool.tag).toBe("v1.0.0");
  });

  describe("release with an attestation", () => {
    const WORKFLOW = "acme/tool/.github/workflows/release.yml";
    const CONTENT = "the asset";
    const digest = `sha256:${new Bun.CryptoHasher("sha256").update(CONTENT).digest("hex")}`;
    // gh, where the download succeeds and the check of the attestation is up to the test.
    const gh = (content: string, verify: (asset: string) => string) => (command: string[], cwd: string) => {
      if (command[1] === "attestation") return verify(command[3]!);
      expect(command[1]).toBe("release");
      writeFileSync(join(cwd, command[command.indexOf("--pattern") + 1]!), content);
      return "";
    };
    beforeEach(() => {
      const { tool } = get("releases.json");
      put("releases.json", { tool: { ...tool, attested: WORKFLOW } });
      pages["repos/acme/tool/releases"] = [release("v1.1.0", OLD, digest)];
      pages["acme/tool/releases/download/v1.1.0/sums.txt"] = ["mac", "linux"]
        .map((target) => `${digest.slice(7)} *tool_1.1.0_${target}.zip\n`)
        .join("");
    });

    test("moves after the release workflow is confirmed for this tag", async () => {
      expect(await bumper(gh(CONTENT, () => "")).bump("tool", { now: false })).toBe("1.1.0");
      const sha256 = digest.slice(7);
      expect(get("releases.json").tool).toMatchObject({
        tag: "v1.1.0",
        attested: WORKFLOW,
        systems: { "aarch64-darwin": { sha256 }, "x86_64-linux": { sha256 } },
      });
      const verifies = commands.filter((command) => command[1] === "attestation");
      expect(verifies.map((command) => command[3]).sort()).toEqual(["tool_1.1.0_linux.zip", "tool_1.1.0_mac.zip"]);
      for (const command of verifies) {
        expect(command.join(" ")).toContain(`--signer-workflow ${WORKFLOW} --source-ref refs/tags/v1.1.0 --deny-self-hosted-runners`);
      }
    });

    test("stays when the attestation does not verify", async () => {
      const refused = gh(CONTENT, (asset) => {
        if (asset.endsWith("_linux.zip")) throw new Error("no matching attestation");
        return "";
      });
      await expect(bumper(refused).bump("tool", { now: false })).rejects.toThrow("nothing was changed");
      expect(get("releases.json").tool.tag).toBe("v1.0.0");
    });

    test("stays when the downloaded file is not the one in the release", async () => {
      await expect(bumper(gh("another file", () => "")).bump("tool", { now: false })).rejects.toThrow("nothing was changed");
      expect(get("releases.json").tool.tag).toBe("v1.0.0");
      expect(commands.some((command) => command[1] === "attestation")).toBe(false);
    });
  });

  test("source: takes the hash that Nix reports for the tag", async () => {
    expect(await bumper(() => '{"hash":"sha256-new"}').bump("built", { now: false })).toBe("1.1.0");
    expect(commands[0]).toEqual(["nix", "flake", "prefetch", "--json", "github:acme/built/v1.1.0"]);
    expect(get("sources.json").built).toEqual({ repo: "acme/built", tag: "v1.1.0", hash: "sha256-new" });
  });

  test("app: moves the download and keeps the signing team", async () => {
    expect(await bumper().bump("app", { now: false })).toBe("2.0.0");
    expect(get("apps.json").app).toEqual({
      version: "2.0.0",
      url: "https://example.com/2.dmg",
      sha256: "c".repeat(64),
      app: "App.app",
      team: "ABCDE12345",
    });
  });

  test("app: adding one needs a real team ID", async () => {
    pages["cask/new.json"] = pages["cask/app.json"];
    await expect(bumper().addApp("new", "not a team")).rejects.toThrow("--team");
    await expect(bumper().addApp("app", "ABCDE12345")).rejects.toThrow("already pinned");
    expect(await bumper().addApp("new", "FGHIJ67890")).toBe("2.0.0");
    expect(get("apps.json").new.team).toBe("FGHIJ67890");
  });

  test("seed: takes a cask after six hours and keeps what a person wrote", async () => {
    pages["homebrew-cask/commits"] = [{ commit: { committer: { date: "2026-12-24T19:00:00Z" } } }];
    expect(await bumper().bump("seed/app", { now: false })).toBe("1.0.0");
    pages["homebrew-cask/commits"] = [{ commit: { committer: { date: "2026-12-24T17:00:00Z" } } }];
    expect(await bumper().bump("seed/app", { now: false })).toBe("2.0.0");
    expect(get("apps.json").app.version).toBe("1.0.0");
    expect(get("seeds.json").app).toEqual({
      version: "2.0.0",
      url: "https://example.com/2.dmg",
      sha256: "c".repeat(64),
      app: "App.app",
      team: "ABCDE12345",
      ids: ["app"],
      cask: "app-in-brewfile",
    });
  });

  test("seed: refuses a cask that now installs another app", async () => {
    pages["cask/app.json"] = { ...(pages["cask/app.json"] as object), artifacts: [{ app: ["Other.app"] }] };
    await expect(bumper().bump("seed/app", { now: false })).rejects.toThrow("now installs Other.app");
    expect(get("seeds.json").app.version).toBe("1.0.0");

    const seeds = get("seeds.json");
    put("seeds.json", { ...seeds, app: { ...seeds.app, app: "Other.app", formerly: ["App.app"] } });
    expect(await bumper().bump("seed/app", { now: false })).toBe("2.0.0");
    expect(get("seeds.json").app).toMatchObject({ app: "Other.app", formerly: ["App.app"] });
  });

  test("seed: takes a GitHub release with its digest, and leaves Chrome to nixpkgs", async () => {
    expect(await bumper().bump("seed/hub", { now: false })).toBe("1.2.0");
    expect(get("seeds.json").hub).toMatchObject({
      url: "https://github.com/acme/tool/releases/download/v1.2.0/tool_1.2.0_mac.zip",
      sha256: "b".repeat(64),
    });
    pages["repos/acme/tool/releases"] = [release("v1.3.0", OLD, null)];
    await expect(bumper().bump("seed/hub", { now: false })).rejects.toThrow("no SHA-256");
    await expect(bumper().bump("seed/browser", { now: false })).rejects.toThrow("just update nixpkgs");
  });

  test("stays put when there is nothing newer, and names an unknown tool", async () => {
    pages["repos/acme/tool/releases"] = [release("v0.9.9", OLD)];
    expect(await bumper().bump("tool", { now: true })).toBe("1.0.0");
    await expect(bumper().bump("ripgrep", { now: false })).rejects.toThrow("just update nixpkgs");
  });

  test("outdated: tells apart what is ready and what is too young, and keeps going after an error", async () => {
    delete pages["repos/acme/built/releases"];
    const entries = Object.fromEntries((await bumper().outdated()).map((entry) => [entry.name, entry]));
    expect(entries.tool).toMatchObject({ current: "1.0.0", ready: "1.1.0", newest: "1.2.0" });
    expect(entries.web).toMatchObject({ ready: "1.1.0", newest: "1.2.0" });
    expect(entries.built?.error).toContain("unexpected request");
    expect(commands).toEqual([]);
  });
});

test("every package and app in nix/packages can be bumped", () => {
  const real = join(import.meta.dir, "..", "nix", "packages");
  const packages = mkdtempSync(join(tmpdir(), "nix-bump-"));
  cpSync(real, packages, { recursive: true });
  const known = createBumper({ packages, now, fetchText: () => Promise.reject(), run: () => "" }).current();
  rmSync(packages, { recursive: true });

  const tools = readFileSync(join(real, "..", "tools.nix"), "utf8");
  const own = [...tools.matchAll(/^ {2}dotfiles\.([\w-]+)/gm)].map((match) => match[1]!);
  expect(own.length).toBeGreaterThan(10);
  expect(own.filter((name) => !(name in known))).toEqual([]);
  // A lock file that no source reads would silently stop getting updates.
  const locks = readdirSync(real).filter((name) => name.endsWith(".json"));
  expect(locks.sort()).toEqual(["apps.json", "releases.json", "seeds.json", "sources.json", "terraform.json"]);
});

test("no pinned entry has the name of a flake input, so `just update <name>` is clear", () => {
  const root = join(import.meta.dir, "..");
  const inputs = flakeInputs(readFileSync(join(root, "flake.lock"), "utf8"));
  const { current } = createBumper({
    packages: join(root, "nix/packages"),
    fetchText: () => Promise.reject(new Error("no network")),
    run: () => "",
    now: new Date(),
  });
  expect(inputs).toContain("nixpkgs");
  expect(Object.keys(current()).filter((name) => inputs.includes(name))).toEqual([]);
});
