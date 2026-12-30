import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { check, type Config, confirmSetupOverwrite, decide, exitCode, type Inputs, parseIgnored, render, runnerDrift } from "./check-drift";
import type { Host } from "./check-drift/host";
import { type Packages, parseBrewfile, unmanagedItems } from "./check-drift/inventory";
import { type Plist, parsePlist, sameSetting } from "./check-drift/plist";
import { declaredSettings } from "./check-drift/settings";

const HOME = "/home/me";
const xml = (value: Plist): string => {
  if (typeof value === "boolean") return `<${value}/>`;
  if (typeof value === "number")
    return Number.isInteger(value) ? `<integer>${value}</integer>` : `<real>${value}</real>`;
  if (typeof value === "string") return `<string>${value.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</string>`;
  if (Array.isArray(value)) return `<array>\n${value.map(xml).join("\n")}\n</array>`;
  return `<dict>\n${Object.entries(value)
    .map(([key, item]) => `<key>${key}</key>\n${xml(item)}`)
    .join("\n")}\n</dict>`;
};
const plist = (value: Plist) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n${xml(value)}\n</plist>`;
/** The line nix-darwin writes into an activation script. */
const write = (target: string, value: Plist) =>
  `launchctl asuser "$(id -u -- me)" sudo --user=me -- defaults write ${target} '${plist(value).replaceAll("'", "'\\''")}'\n`;

const SCRIPT = [
  'echo >&2 "user defaults..."\n',
  write("-g KeyRepeat", 1),
  write("-g com.apple.trackpad.scaling", 8.5),
  write("com.apple.dock autohide", true),
  write("NSGlobalDomain AppleLanguages", ["en-JP", "ja-JP"]),
  write("com.example.app title", "it's <b> & more"),
  write("com.apple.symbolichotkeys AppleSymbolicHotKeys -dict-add 64", { enabled: false, value: { type: "standard" } }),
].join("");

const LIVE: Record<string, Plist> = {
  NSGlobalDomain: { KeyRepeat: 1, "com.apple.trackpad.scaling": 8.5, AppleLanguages: ["en-JP", "ja-JP"], Other: 5 },
  "com.apple.dock": { autohide: 1 },
  "com.example.app": { title: "it's <b> & more" },
  "com.apple.symbolichotkeys": {
    AppleSymbolicHotKeys: { "60": { enabled: true }, "64": { enabled: 0, value: { type: "standard" } } },
  },
};

type Fake = {
  live?: Record<string, Plist>;
  /** Command line -> stdout, or undefined to fail. */
  commands?: Record<string, string | undefined>;
  files?: Record<string, string>;
  folders?: Record<string, string[]>;
  paths?: string[];
  unreadable?: string[];
};

const COMMANDS: Record<string, string | undefined> = {
  "git status --porcelain": "",
  "git branch --show-current": "main\n",
  "git rev-parse HEAD": "aaa\n",
  "git ls-remote origin refs/heads/main": "aaa\trefs/heads/main\n",
  "brew info --json=v2 --installed --cask": JSON.stringify({
    casks: [
      {
        token: "vpn",
        artifacts: [{ uninstall: [{ quit: "com.vpn.app", launchctl: ["com.vpn.helper"] }] }, { pkg: ["x.pkg"] }],
      },
      { token: "orca", artifacts: [{ app: ["Orca.app"] }] },
    ],
  }),
  "brew leaves --installed-on-request": "tailscale\n",
  "brew tap": "homebrew/core\nstablyai/orca\n",
  "mas list": "497799835  Xcode  (27.1)\n",
  "npm prefix -g": "/nix/store/node\n",
  "mise --cd / ls --json --installed": JSON.stringify({ node: [{ version: "22.1.0" }] }),
  "mise --cd / ls --json --prunable": "{}",
  "uv tool list": "No tools installed\n",
};

function fakeHost({
  live = LIVE,
  commands = {},
  files = {},
  folders = {},
  paths = [],
  unreadable = [],
}: Fake = {}): Host {
  const outputs = { ...COMMANDS, ...commands };
  const texts: Record<string, string> = {
    "/nix/store/active/activate": SCRIPT,
    "/nix/var/nix/profiles/system-1-link/activate": SCRIPT,
    ...files,
  };
  const names: Record<string, string[]> = {
    "/nix/var/nix/profiles": ["system", "system-1-link", "default"],
    "/Applications": ["Orca.app", "VPN.app", "Xcode.app", "Safari.app"],
    "/Library/LaunchDaemons": ["com.vpn.helper.plist", "sh.brew.tailscale.plist", "org.nixos.nix-daemon.plist"],
    ...folders,
  };
  const ids: Record<string, string> = { "VPN.app": "com.vpn.app", "Safari.app": "com.apple.Safari" };
  return {
    home: HOME,
    run: async (command) => {
      const line = command
        .filter((word, index) => word !== "--no-optional-locks" && word !== "-C" && command[index - 1] !== "-C")
        .join(" ");
      if (command[0] === "/usr/bin/defaults") {
        return { ok: true, stdout: plist(live[command.at(-2) ?? ""] ?? {}), error: "" };
      }
      if (command[0] === "/usr/bin/plutil") {
        const id = ids[(command.at(-1) ?? "").split("/")[2] ?? ""];
        return { ok: id !== undefined, stdout: id ?? "", error: "no such key" };
      }
      const stdout = outputs[line];
      return {
        ok: stdout !== undefined,
        stdout: stdout ?? "",
        error: stdout === undefined ? `no answer from ${line}` : "",
      };
    },
    readFile: (path) => {
      if (unreadable.includes(path)) throw new Error("Operation not permitted");
      return texts[path];
    },
    list: (path) => names[path] ?? [],
    exists: (path) => paths.includes(path) || path === "/Applications/Xcode.app/Contents/_MASReceipt",
  };
}

const CONFIG = {
  checkout: "/home/me/dotfiles",
  system: "/nix/store/active",
  macos: {
    activation: SCRIPT,
    brewfile: 'brew "tailscale"\ncask "vpn"\ncask "stablyai/orca/orca", trusted: true\nmas "Xcode", id: 497799835\n',
    agents: ["org.nixos.nix-daemon"],
  },
} satisfies Config;
const withActivation = (activation: string): Config => ({ ...CONFIG, macos: { ...CONFIG.macos, activation } });
const run = (fake: Fake = {}, inputs: Partial<Inputs> = {}) =>
  check(fakeHost(fake), {
    config: CONFIG,
    miseConfig: "[tools]\n",
    ignored: [],
    runningSystem: "/nix/store/active",
    ...inputs,
  });
const texts = async (fake: Fake, inputs?: Partial<Inputs>) =>
  (await run(fake, inputs)).findings.map(({ state, text }) => `${state}: ${text}`);
const withLive = (domain: string, values: Record<string, Plist>) => ({
  ...LIVE,
  [domain]: { ...(LIVE[domain] as Record<string, Plist>), ...values },
});

describe("a clean Mac", () => {
  test("is quiet and exits with 0", async () => {
    const report = await run();
    expect(report.findings).toEqual([]);
    expect(exitCode(report)).toBe(0);
    expect(render(report)).toBe(
      "no drift (6 settings; dropped settings are known back to generation 1, the oldest of 1 on disk)",
    );
  });
});

describe("settings", () => {
  test("one value changed by hand is the only finding", async () => {
    const report = await run({ live: withLive("NSGlobalDomain", { KeyRepeat: 2 }) });
    expect(report.findings.map(({ text }) => text)).toEqual([
      "NSGlobalDomain KeyRepeat: config 1, this Mac 2 (changed outside Nix)",
    ]);
    expect(exitCode(report)).toBe(1);
  });

  test("one entry of a dictionary is compared, not its neighbours", async () => {
    const live = { ...LIVE, "com.apple.symbolichotkeys": { AppleSymbolicHotKeys: { "60": { enabled: false } } } };
    expect(await texts({ live })).toEqual([
      'drift: com.apple.symbolichotkeys AppleSymbolicHotKeys 64: config {"enabled":false,"value":{"type":"standard"}}, this Mac not set (changed outside Nix)',
    ]);
  });

  test("an unreadable value is not checked, never no drift", async () => {
    const live = { ...LIVE, "com.example.app": {} };
    const report = await run({ live, paths: [`${HOME}/Library/Containers/com.example.app`] });
    expect(report.findings).toHaveLength(1);
    expect(report.findings[0]).toMatchObject({ state: "unknown" });
    expect(report.findings[0]?.text).toStartWith("could not check com.example.app title");
    expect(exitCode(report)).toBe(2);
    expect(render(report)).toContain("[not checked]");
  });

  test("a system domain whose file cannot be read is not checked", async () => {
    const activation = SCRIPT + write("/Library/Preferences/com.apple.loginwindow GuestEnabled", false);
    const report = await run(
      { unreadable: ["/Library/Preferences/com.apple.loginwindow.plist"] },
      { config: withActivation(activation) },
    );
    expect(report.findings.map(({ state }) => state)).toEqual(["unknown"]);
  });

  test("an activation script without settings is a failed check", () => {
    expect(run({}, { config: withActivation("exit 0") })).rejects.toThrow("no declared settings");
  });
});

describe("settings with a command of their own", () => {
  const activation = `${SCRIPT}/usr/libexec/ApplicationFirewall/socketfilterfw --setglobalstate on\n    /usr/bin/pmset -a displaysleep 30\n`;
  const look = (state: string | undefined, power: string | undefined) =>
    texts(
      {
        commands: {
          "/usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate": state,
          "/usr/bin/pmset -g custom": power,
        },
      },
      { config: withActivation(activation) },
    );
  const minutes = (battery: number, power: number) =>
    `Battery Power:\n displaysleep         ${battery}\nAC Power:\n displaysleep         ${power}\n`;

  test("the declared values are quiet, also with every connection blocked", async () => {
    expect(await look("Firewall is enabled. (State = 1)\n", minutes(30, 30))).toEqual([]);
    expect(await look("Firewall is enabled. (State = 2)\n", minutes(30, 30))).toEqual([]);
  });

  test("other values are drift", async () => {
    expect(await look("Firewall is disabled. (State = 0)\n", minutes(5, 30))).toEqual([
      "drift: firewall enabled: config true, this Mac false (not declared at the last apply)",
      'drift: power displaysleep: config 30, this Mac "5 and 30" (not declared at the last apply)',
    ]);
  });

  test("no answer, or one in another form, is not checked", async () => {
    expect(await look(undefined, "nothing")).toEqual([
      "unknown: could not check firewall enabled: no answer from /usr/libexec/ApplicationFirewall/socketfilterfw --getglobalstate",
      "unknown: could not check power displaysleep: unexpected answer from /usr/bin/pmset",
    ]);
  });
});

describe("dropped settings", () => {
  const older = (script: string) => ({
    files: { "/nix/var/nix/profiles/system-1-link/activate": script },
  });

  test("a key that only an earlier generation declared is reported while it is set", async () => {
    expect(await texts(older(SCRIPT + write("-g Other", 5)))).toEqual([
      "drift: NSGlobalDomain Other: still 5, last declared by generation 1",
    ]);
    expect(await texts(older(SCRIPT + write("-g Gone", 5)))).toEqual([]);
  });

  test("a dropped dictionary entry is reported although its neighbour is still declared", async () => {
    const entry = write("com.apple.symbolichotkeys AppleSymbolicHotKeys -dict-add 60", { enabled: true });
    expect(await texts(older(SCRIPT + entry))).toEqual([
      'drift: com.apple.symbolichotkeys AppleSymbolicHotKeys 60: still {"enabled":true}, last declared by generation 1',
    ]);
  });

  test("a generation that cannot be read is not checked", async () => {
    const found = await texts({ unreadable: ["/nix/var/nix/profiles/system-1-link/activate"] });
    expect(found).toEqual(["unknown: could not check earlier generations: Operation not permitted"]);
  });
});

describe("tools, apps, and agents", () => {
  test("one tool that the config does not have is the only finding", async () => {
    expect(await texts({ commands: { "brew leaves --installed-on-request": "tailscale\nwget\n" } })).toEqual([
      "drift: formula: wget",
    ]);
  });

  test("every other source reports its own", async () => {
    const found = await texts({
      commands: {
        "mas list": "497799835  Xcode  (27.1)\n1  Some Game  (1.0)\n",
        "mise --cd / ls --json --installed": JSON.stringify({ node: [{ version: "22.1.0" }, { version: "20.0.0" }] }),
        "mise --cd / ls --json --prunable": JSON.stringify({ node: [{ version: "20.0.0" }] }),
        "uv tool list": "yt-dlp v1\n- yt-dlp\n",
      },
      files: { [`${HOME}/.cargo/.crates2.json`]: '{"installs":{"mdv 0.1.0 (registry+x)":{}}}' },
      folders: {
        "/Applications": ["Orca.app", "Stray.app"],
        "/nix/store/node/lib/node_modules": ["npm", "@scope"],
        "/nix/store/node/lib/node_modules/@scope": ["tool"],
        [`${HOME}/Library/LaunchAgents`]: ["local.job.plist"],
      },
    });
    expect(found).toEqual([
      "drift: App Store: Some Game (1)",
      "drift: app: /Applications/Stray.app",
      `drift: login agent: ${HOME}/Library/LaunchAgents/local.job.plist`,
      "drift: npm: @scope/tool",
      "drift: mise: node 20.0.0",
      "drift: cargo: mdv 0.1.0",
      "drift: uv: yt-dlp v1",
    ]);
  });

  test("a version that a clone pins is no leftover, also when mise was never used there", async () => {
    const versions = ["18.1.0", "20.0.0", "22.9.0", "22.10.0", "24.1.0"].map((version) => ({ version }));
    const root = `${HOME}/ghq`;
    const files = {
      [`${root}/a/.nvmrc`]: "v18.1.0\n",
      [`${root}/b/.node-version`]: "22",
      [`${root}/c/.tool-versions`]: "# tools\nnodejs 24.1.0 # why\nzig 0.10.1\n",
    };
    const search =
      `/usr/bin/find ${root} -maxdepth 7 ( -name node_modules -o -name .git ) -prune -o -type f ` +
      "( -name .ruby-version -o -name .node-version -o -name .nvmrc -o -name .python-version -o -name .tool-versions ) -print";
    const commands = {
      "mise --cd / ls --json --installed": JSON.stringify({ node: versions }),
      "mise --cd / ls --json --prunable": JSON.stringify({ node: versions }),
      [search]: `${Object.keys(files).join("\n")}\n`,
    };
    expect(await texts({ commands, files, paths: [root] })).toEqual(["drift: mise: node 20.0.0, 22.9.0"]);
    expect(await texts({ commands: { ...commands, [search]: undefined }, files, paths: [root] })).toEqual([
      `unknown: could not check mise tools: no answer from ${search}`,
    ]);
  });

  test("a second source of declared apps is added to the Brewfile", async () => {
    const seeds = { ...parseBrewfile(""), cask: new Set(["wget-app"]), apps: new Set(["Stray.app"]) };
    const host = fakeHost({
      folders: { "/Applications": ["Orca.app", "Stray.app", "Other.app"], "/Library/LaunchDaemons": [] },
    });
    const look = (packages: Packages[]) =>
      unmanagedItems(host, { macos: { packages, agents: [] }, mise: [] }).then((found) => found.map(({ text }) => text));
    const brewfile = parseBrewfile(CONFIG.macos.brewfile);
    expect(await look([brewfile])).toEqual(["app: /Applications/Stray.app", "app: /Applications/Other.app"]);
    expect(await look([brewfile, seeds])).toEqual(["app: /Applications/Other.app"]);
  });

  test("a tool that does not answer is not checked, and the others still are", async () => {
    const found = await texts({ commands: { "uv tool list": undefined, "brew tap": "a/b\n" } });
    expect(found).toEqual(["drift: tap: a/b", "unknown: could not check uv tools: no answer from uv tool list"]);
  });
});

describe("the system and the clone", () => {
  test("another active system", async () => {
    expect(
      (await run({}, { config: { ...CONFIG, system: "/nix/store/new" } })).findings.map(({ area }) => area),
    ).toEqual(["system"]);
  });

  test("uncommitted changes and unfetched commits", async () => {
    const found = await texts({
      commands: {
        "git status --porcelain": " M .zshrc\n",
        "git ls-remote origin refs/heads/main": "bbb\trefs/heads/main\n",
      },
    });
    expect(found).toEqual([
      "drift: uncommitted changes in /home/me/dotfiles:\n     M .zshrc",
      "drift: origin/main has commits that this clone has not fetched, so it is behind",
    ]);
  });

  test("ahead of a known origin/main", async () => {
    const found = await texts({
      commands: {
        "git ls-remote origin refs/heads/main": "bbb\trefs/heads/main\n",
        "git cat-file -e bbb^{commit}": "",
        "git rev-list --left-right --count HEAD...bbb": "2\t0\n",
      },
    });
    expect(found).toEqual(["drift: 0 commits behind and 2 commits ahead of origin/main"]);
  });

  test("no network", async () => {
    const report = await run({ commands: { "git ls-remote origin refs/heads/main": undefined } });
    expect(exitCode(report)).toBe(2);
  });
});

describe("Linux", () => {
  const config: Config = { checkout: CONFIG.checkout, system: "/nix/store/active", hostName: "box" };
  const linux = (commands: Fake["commands"] = {}) => ({ commands: { "uname -n": "box\n", ...commands } });

  test("compares nothing that only a Mac has", async () => {
    const report = await run(linux({ "brew tap": undefined, "mas list": undefined }), { config });
    expect(render(report)).toBe("no drift (no macOS settings)");
  });

  test("another generation, another name, and a tool of its own", async () => {
    const found = await texts(linux({ "uname -n": "old\n", "uv tool list": "yt-dlp v1\n" }), {
      config,
      runningSystem: "/nix/store/older",
    });
    expect(found).toEqual([
      "drift: the active system is not the one this config builds; run `just build` and `just apply`",
      "drift: the machine is named old, the config says box",
      "drift: uv: yt-dlp v1",
    ]);
  });
});

describe("before apply", () => {
  const built = "/nix/store/built";
  const newer = SCRIPT.replace("<integer>1</integer>", "<integer>3</integer>");
  const before = (live: Record<string, Plist>, script = newer) =>
    run({ live, files: { [`${built}/activate`]: script } }, { built });

  test("a value the config changed goes through without a question", async () => {
    const report = await before(LIVE);
    expect(report.findings.map(({ text }) => text)).toEqual([
      "NSGlobalDomain KeyRepeat: config 3, this Mac 1 (the config changed since the last apply)",
    ]);
    expect(decide(report, false, undefined).go).toBe(true);
    expect(confirmSetupOverwrite(report)).toEqual({ go: true, text: "" });
  });

  test("a value changed by hand stops without a terminal, asks with one, and goes on with the flag", async () => {
    const report = await before(withLive("NSGlobalDomain", { KeyRepeat: 2 }));
    expect(decide(report, false, undefined)).toMatchObject({ go: false });
    expect(decide(report, false, undefined).text).toContain("KeyRepeat: config 3, this Mac 2");
    expect(decide(report, false, () => false).go).toBe(false);
    expect(decide(report, false, () => true).go).toBe(true);
    expect(decide(report, true, undefined).go).toBe(true);
  });

  test("a declared key that was deleted by hand stops, and one that was never declared does not", async () => {
    const { KeyRepeat: _, ...rest } = LIVE.NSGlobalDomain as Record<string, Plist>;
    const deleted = await before({ ...LIVE, NSGlobalDomain: rest });
    expect(decide(deleted, false, undefined).go).toBe(false);
    const added = await before(LIVE, SCRIPT + write("-g NewKey", 1));
    expect(decide(added, false, undefined).go).toBe(true);
  });

  test("a value set by hand that the config already agrees with does not stop", async () => {
    expect(decide(await before(withLive("NSGlobalDomain", { KeyRepeat: 3 })), false, undefined).go).toBe(true);
  });

  test("a value that cannot be read stops", async () => {
    const report = await run(
      {
        live: { ...LIVE, "com.example.app": {} },
        files: { [`${built}/activate`]: SCRIPT },
        paths: [`${HOME}/Library/Containers/com.example.app`],
      },
      { built },
    );
    expect(decide(report, false, undefined).go).toBe(false);
    expect(confirmSetupOverwrite(report)).toMatchObject({ go: false });
    expect(confirmSetupOverwrite(report).text).toContain("could not check existing macOS settings");
  });
});

describe("the not-managed list", () => {
  test("silences what it names, also with *, and nothing else", async () => {
    const ignored = parseIgnored('[[ignore]]\nkind = "brew"\nname = "wg*"\nreason = "test"\n', "list");
    const commands = { "brew leaves --installed-on-request": "wget\njq\n" };
    expect(await texts({ commands }, { ignored })).toEqual(["drift: formula: jq"]);
  });

  test("never silences a failed check", async () => {
    const ignored = parseIgnored('[[ignore]]\nkind = "setting"\nname = "*"\nreason = "test"\n', "list");
    const report = await run(
      { live: { ...LIVE, "com.example.app": {} }, paths: [`${HOME}/Library/Containers/com.example.app`] },
      { ignored },
    );
    expect(exitCode(report)).toBe(2);
  });

  test("needs a reason, and the tracked list is valid", () => {
    expect(() => parseIgnored('[[ignore]]\nkind = "app"\nname = "X.app"\n', "list")).toThrow("a reason");
    const file = join(import.meta.dir, "../nix/unmanaged.toml");
    expect(parseIgnored(readFileSync(file, "utf8"), file).length).toBeGreaterThan(0);
  });
});

test("only the same observed inventory drift is expected on a clean Mac runner", async () => {
  const baseline = new Set(["formula: wget"]);
  const report = await run({ commands: { "brew leaves --installed-on-request": "wget\njq\n" } });
  const { expected, remaining } = runnerDrift(report, baseline);
  expect(expected.map(({ text }) => text)).toEqual(["formula: wget"]);
  expect(remaining.findings.map(({ text }) => text)).toContain("formula: jq");
  expect(exitCode(remaining)).toBe(1);

  const expectedOnly = { scope: report.scope, findings: expected };
  expect(exitCode(runnerDrift(expectedOnly, baseline).remaining)).toBe(0);

  const unreadable = { ...expectedOnly, findings: expected.map((finding) => ({ ...finding, state: "unknown" as const })) };
  expect(exitCode(runnerDrift(unreadable, baseline).remaining)).toBe(2);
});

describe("values", () => {
  test("a string of spaces is not an empty string", () => {
    expect(parsePlist("<dict>\n  <key>a</key>\n  <string>  </string>\n  <key>b</key> <string></string>\n</dict>")).toEqual({
      a: "  ",
      b: "",
    });
  });

  test("types that macOS reads alike are the same", () => {
    expect(sameSetting(true, 1)).toBe(true);
    expect(sameSetting(false, 0)).toBe(true);
    expect(sameSetting(1.5, "1.5")).toBe(true);
    expect(sameSetting(0.8869205, 0.88692051)).toBe(true);
    expect(sameSetting({ a: [true] }, { a: [1] })).toBe(true);
  });

  test("other values are not", () => {
    expect(sameSetting(true, 0)).toBe(false);
    expect(sameSetting(1, 2)).toBe(false);
    expect(sameSetting("1", "1.0")).toBe(false);
    expect(sameSetting(["a", "b"], ["b", "a"])).toBe(false);
    expect(sameSetting({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(sameSetting("", 0)).toBe(false);
  });

  test("a property list with every type", () => {
    const text =
      '<plist version="1.0"><dict><key>a</key><real>1.5</real><key>b</key><array/><key>c</key><data>\n\tAAE=\n</data>' +
      "<key>d</key><string></string><key>e</key><dict><key>&lt;f&gt;</key><false/></dict></dict></plist>";
    expect(parsePlist(text)).toEqual({ a: 1.5, b: [], c: "AAE=", d: "", e: { "<f>": false } });
    expect(() => parsePlist("Error: no such domain")).toThrow();
  });

  test("other forms of `defaults write`", () => {
    const script = [
      "# defaults write com.example.a comment 1",
      "/usr/bin/defaults -currentHost write com.example.a key -bool yes",
      "defaults write ~me/Library/Preferences/ByHost/com.example.b other -int 4",
      "defaults write com.example.a twice one",
      "defaults write com.example.a twice two",
    ].join("\n");
    expect(declaredSettings(script, HOME)).toEqual([
      { domain: "com.example.a", key: "key", currentHost: true, value: true },
      { domain: `${HOME}/Library/Preferences/ByHost/com.example.b`, key: "other", currentHost: false, value: 4 },
      { domain: "com.example.a", key: "twice", currentHost: false, value: "two" },
    ]);
    expect(() => declaredSettings("defaults write com.example.a key -data 00", HOME)).toThrow("cannot read the value");
  });
});
