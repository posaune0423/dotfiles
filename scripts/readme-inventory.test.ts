import { afterAll, beforeAll, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { appName } from "./readme-catalog";

const root = new URL("../", import.meta.url);
const fixture = mkdtempSync(join(tmpdir(), "readme-inventory-"));
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const write = (path: string, content: string) => writeFileSync(join(fixture, path), content);

beforeAll(() => {
  for (const path of [
    "README.md",
    ".config/ghostty/config",
    ".config/homebrew/Brewfile",
    ".config/karabiner/karabiner.json",
    ".config/macos/app-shortcuts.toml",
    ".config/macos/defaults.conf",
    ".config/macos/network/active-profile",
    ".config/mise/config.toml",
    ".config/nvim/lua/config/options.lua",
    ".config/raycast/defaults.conf",
    ".config/cursor/settings.json",
    "nix/apps.nix",
    "nix/linux-tools.nix",
    "nix/login-apps.nix",
    "nix/modules/agent-launchers.nix",
    "nix/modules/darwin/default.nix",
    "nix/modules/darwin/defaults.nix",
    "nix/modules/darwin/idle.nix",
    "nix/modules/darwin/system.nix",
    "nix/modules/home/darwin/chrome.nix",
    "nix/modules/home/programs/cursor.nix",
    "nix/modules/home/programs/wezterm.nix",
    "nix/modules/nixos/default.nix",
    "nix/packages/apps.json",
    "nix/packages/seeds.json",
    "nix/tools.nix",
    "scripts/macos-app-shortcut-workflow.ts",
    "scripts/readme-catalog.ts",
    "scripts/readme-inventory.ts",
    "scripts/readme-nix-settings.ts",
    "scripts/readme-windows-settings.ts",
    "scripts/setup-release.ts",
    "scripts/install-windows.ps1",
    "scripts/windows.winget",
  ]) {
    const destination = join(fixture, path);
    mkdirSync(dirname(destination), { recursive: true });
    copyFileSync(new URL(path, root), destination);
  }
});

afterAll(() => rmSync(fixture, { recursive: true, force: true }));

const run = (...args: string[]) => Bun.spawnSync([
  process.execPath, "--no-env-file", "--no-install", "scripts/readme-inventory.ts", ...args,
], { cwd: fixture });
const fixtureReadme = () => readFileSync(join(fixture, "README.md"), "utf8");

test("a Mac-only tool needs a nonblank purpose before README generation", () => {
  const path = "nix/linux-tools.nix";
  const source = read(path);
  try {
    for (const purpose of [" ", ""]) {
      write(path, source.replace(/mas = "[^"]+";/, `mas = "${purpose}";`));
      for (const result of [run("--write"), run()]) {
        expect(result.exitCode).toBe(1);
        expect(result.stderr.toString()).toContain("missing a tool purpose for mas");
        expect(result.stderr.toString()).not.toContain("TypeError");
      }
      expect(fixtureReadme()).toBe(read("README.md"));
    }
  } finally {
    write(path, source);
    write("README.md", read("README.md"));
  }
  expect(run("--write").exitCode).toBe(0);
  expect(fixtureReadme()).toContain("| `mas` (Mac) | Installs from the Mac App Store |");
});

test("Brewfile literal options and comments may contain if and unless", () => {
  const path = ".config/homebrew/Brewfile";
  const source = read(path);
  write(path, source.replace('cask "firefox"\n', 'cask "firefox", args: ["if", \'unless\'], greedy: false # if that changes\n'));
  try {
    expect(run().exitCode).toBe(0);
  } finally {
    write(path, source);
  }
});

for (const clause of ["if OS.linux?", "unless OS.mac?"]) {
  test(`Brewfile rejects ${clause} after options`, () => {
    const path = ".config/homebrew/Brewfile";
    const source = read(path);
    write(path, source.replace('cask "firefox"\n', `cask "firefox", greedy: false ${clause}\n`));
    try {
      const check = run();
      const regenerate = run("--write");
      expect(check.exitCode).toBe(1);
      expect(regenerate.exitCode).toBe(1);
      expect(regenerate.stderr.toString()).toContain(clause);
      expect(fixtureReadme()).toBe(read("README.md"));
    } finally {
      write(path, source);
    }
  });
}

test("an unsupported escape in a Mac App Store name cannot silently disappear", () => {
  const path = ".config/homebrew/Brewfile";
  const source = read(path);
  write(path, source + '\nmas "Example \\"Quoted\\" App", id: 123456\n');
  try {
    expect(run().stderr.toString()).toContain("cannot read Brewfile declarations");
    expect(run("--write").exitCode).toBe(1);
    expect(fixtureReadme()).toBe(read("README.md"));
  } finally {
    write(path, source);
  }
});

for (const comment of ["# ];\n", "/* ]; */"]) {
  test(`Chrome list ignores ${comment.trim()} and requires the real closing bracket`, () => {
    const path = "nix/modules/home/darwin/chrome.nix";
    const source = read(path);
    const id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const sourceWithEntry = source.replace("extensions = [ ];", `extensions = [ ${comment} { id = "${id}"; } ];`);
    const checks = Bun.which("nix-instantiate") ? [[], ["--verify-nix"]] : [[]];
    try {
      write(path, sourceWithEntry);
      for (const args of checks) expect(run(...args).exitCode).toBe(1);
      expect(run("--write").exitCode).toBe(0);
      expect(fixtureReadme()).toContain("| Chrome extension | `" + id + "` |");
      for (const args of checks) expect(run(...args).exitCode).toBe(0);

      write(path, sourceWithEntry.replace('"; } ];', '"; } ;'));
      for (const args of checks) expect(run(...args).exitCode).toBe(1);
      expect(run("--write").exitCode).toBe(1);
    } finally {
      write(path, source);
      write("README.md", read("README.md"));
    }
  });
}

test("Chrome list reads the configured extensions, even with a same-named local binding", () => {
  const path = "nix/modules/home/darwin/chrome.nix";
  const source = read(path);
  const id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  write(path, "let extensions = [ ]; in\n" +
    source.replace("extensions = [ ];", `extensions = [ { id = "${id}"; } ];`));
  const checks = Bun.which("nix-instantiate") ? [[], ["--verify-nix"]] : [[]];
  try {
    expect(checks.map((args) => run(...args).exitCode)).toEqual(checks.map(() => 1));
    expect(run("--write").exitCode).toBe(0);
    expect(fixtureReadme()).toContain("| Chrome extension | `" + id + "` |");
    for (const args of checks) expect(run(...args).exitCode).toBe(0);
  } finally {
    write(path, source);
    write("README.md", read("README.md"));
  }
});

test("the unmodified declarations match the checked-in README", () => {
  const check = run();
  expect(check.stderr.toString()).toBe("");
  expect(check.exitCode).toBe(0);
});

const nixosPath = "nix/modules/nixos/default.nix";
const sshDefault = "services.openssh.enable = lib.mkDefault false;";
for (const [description, declaration] of [
  ["before the path", `/* backend */ ${sshDefault}`],
  ["inside the path", "services /* group */ . openssh . /* option */ enable = lib.mkDefault false;"],
  ["before equals", "services.openssh.enable /* backend */ = lib.mkDefault false;"],
  ["after equals", "services.openssh.enable = /* backend */ lib.mkDefault false;"],
  ["inside the value", "services.openssh.enable = lib /* helper */ . mkDefault /* value */ false;"],
  ["before the semicolon", "services.openssh.enable = lib.mkDefault false /* backend */ ;"],
  ["after the semicolon", `${sshDefault} /* backend */`],
  ["across lines", "services. # SSH\n    openssh.enable # default\n    = # overrideable\n    lib.mkDefault false # constraint\n    ;"],
]) {
  test(`Nix binding comments ${description} keep the generated README current`, () => {
    const source = read(nixosPath);
    expect(source).toContain(sshDefault);
    write(nixosPath, source.replace(sshDefault, declaration));
    try {
      expect(run().exitCode).toBe(0);
      expect(run("--write").exitCode).toBe(0);
      expect(fixtureReadme()).toBe(read("README.md"));
    } finally {
      write(nixosPath, source);
      write("README.md", read("README.md"));
    }
  });
}

test("both documented Nix settings on the same line appear in the README", () => {
  const source = read(nixosPath);
  const firewall = "networking.firewall.enable = true;";
  expect(source).toContain(firewall);
  expect(source).toContain(sshDefault);
  write(nixosPath, source.replace(sshDefault, "").replace(firewall,
    "networking.firewall.enable = false; services.openssh.enable = lib.mkDefault true;"));
  try {
    expect(run().exitCode).toBe(1);
    expect(run("--write").exitCode).toBe(0);
    expect(fixtureReadme()).toContain("| Firewall | Off |\n| SSH server | On |");
    expect(run().exitCode).toBe(0);
  } finally {
    write(nixosPath, source);
    write("README.md", read("README.md"));
  }
});

test("comment markers and apparent bindings inside Nix strings remain literal", () => {
  const path = "nix/modules/darwin/defaults.nix";
  const source = read(path);
  const target = 'NewWindowTarget = "Home";';
  const value = "Home # ; ignored.binding = true; /* literal */";
  expect(source).toContain(target);
  write(path, source.replace(target, `NewWindowTarget = /* preserve label */ "${value}";`));
  try {
    expect(run().exitCode).toBe(1);
    expect(run("--write").exitCode).toBe(0);
    expect(fixtureReadme()).toContain(`| Finder new window | \`${value}\` |`);
    expect(run().exitCode).toBe(0);
  } finally {
    write(path, source);
    write("README.md", read("README.md"));
  }
});

test("the Apple Silicon CLI list includes its driver and local Colima command", () => {
  expect(fixtureReadme()).toContain("| **Apple silicon only** |  |\n| `krunkit` |");
  expect(fixtureReadme()).toMatch(/\| `colima-local` \| [^\n]*\]\(docs\/colima\.md\)/);
  expect(run().exitCode).toBe(0);
});

function evaluateAppleSiliconTools(nix: string): string[] {
  // Evaluate the real list with names in place of packages. No nixpkgs import or build is needed.
  const source = readFileSync(join(fixture, "nix/tools.nix"), "utf8");
  const packageNames = source.match(/[a-zA-Z_][\w-]*/g) ?? [];
  const packages = Object.fromEntries(packageNames.map((name) => [name, name]));
  const expression = `{ path }:
    let packages = builtins.fromJSON ${JSON.stringify(JSON.stringify(packages))};
    in import (builtins.toPath path) (packages // {
      dotfiles = packages;
      lib.optionals = condition: items: if condition then items else [];
      lib.lowPrio = package: package;
      stdenv.hostPlatform = { isDarwin = true; system = "aarch64-darwin"; };
      python3.withPackages = _: "python3 + pip";
      writeShellApplication = args: args.name;
    })`;
  const evaluated = Bun.spawnSync([nix, "--eval", "--strict", "--json", "--expr", expression,
    "--argstr", "path", join(fixture, "nix/tools.nix")]);
  expect(evaluated.stderr.toString()).toBe("");
  expect(evaluated.exitCode).toBe(0);
  return JSON.parse(evaluated.stdout.toString());
}

for (const { name, anchor, change, output } of [
  { name: "after krunkit on Apple Silicon", anchor: "  krunkit\n", change: "  krunkit\n  wget\n",
    output: "| `wget` |" },
  { name: "on the same line as ctx7", anchor: "  ctx7\n", change: "  ctx7 wget\n",
    output: "| `wget` |" },
]) {
  test(`wget ${name} makes the inventory stale and is listed after regeneration`, () => {
    const path = "nix/tools.nix";
    const catalog = "scripts/readme-catalog.ts";
    const original = read(path);
    const nix = Bun.which("nix-instantiate");
    const baseline = nix ? evaluateAppleSiliconTools(nix) : [];
    expect(original).toContain(anchor);
    write(path, original.replace(anchor, change));
    try {
      if (nix) {
        const tools = evaluateAppleSiliconTools(nix);
        expect(tools).toHaveLength(baseline.length + 1);
        expect(tools).toContain("wget");
      }
      const before = fixtureReadme();
      const missing = run();
      expect(missing.exitCode).toBe(1);
      expect(missing.stderr.toString()).toContain("missing a tool purpose for wget");
      write(catalog, read(catalog).replace("  zsh:", '  wget: "Download files",\n  zsh:'));
      const check = run();
      const regenerate = run("--write");
      expect({ check: check.exitCode, regenerate: regenerate.exitCode, updated: fixtureReadme() !== before })
        .toEqual({ check: 1, regenerate: 0, updated: true });
      expect(fixtureReadme()).toContain(output);
      expect(run().exitCode).toBe(0);
    } finally {
      write(path, original);
      write(catalog, read(catalog));
      write("README.md", read("README.md"));
    }
  });
}

test("a login app after a bracketed comment appears in the README inventory", () => {
  const path = "nix/login-apps.nix";
  const original = read(path);
  const anchor = '  "Raycast"\n';
  const readmeLoginApps = () => [...fixtureReadme().matchAll(/^\| ([^|]+?) \| [^|]*Start at login \|$/gm)]
    .map(([, name]) => name);
  const expected = [...readmeLoginApps(), "Slack", "Zoom"].sort();
  expect(original).toContain(anchor);
  write(path, original.replace(anchor, `${anchor}  # [Messaging]\n  "Slack"\n  "Zoom"\n  "zoom.us"\n`));
  try {
    // The Bun-only CI job runs before installing Nix. Cross-check with Nix when available.
    const nix = Bun.which("nix-instantiate");
    if (nix) {
      const evaluated = Bun.spawnSync([nix, "--eval", "--strict", "--json", path], { cwd: fixture });
      expect(evaluated.exitCode).toBe(0);
      const names = JSON.parse(evaluated.stdout.toString()) as string[];
      expect([...new Set(names.map(appName))].sort()).toEqual(expected);
    }
    expect(run().exitCode).toBe(1);
    expect(run("--write").exitCode).toBe(0);
    expect(readmeLoginApps().sort()).toEqual(expected);
    expect(run().exitCode).toBe(0);
  } finally {
    write(path, original);
    write("README.md", read("README.md"));
  }
});

test("Grok Build aliases share Cursor's app row", () => {
  const brew = ".config/homebrew/Brewfile";
  const login = "nix/login-apps.nix";
  write(brew, read(brew).replace(/^cask "grok-build-app".*$/m, '$&\ncask "grok-build"'));
  write(login, read(login).replace('  "Raycast"\n', '  "Raycast"\n  "Cursor"\n  "Grok Build"\n'));
  try {
    expect(run("--write").exitCode).toBe(0);
    expect(fixtureReadme().match(/^\| Cursor \| AI code editor \|$/gm)).toHaveLength(1);
    expect(fixtureReadme().match(/^\| Cursor \| Seed on first install, Start at login \|$/gm)).toHaveLength(1);
    expect(fixtureReadme()).not.toContain("| Grok Build |");
  } finally {
    write(brew, read(brew));
    write(login, read(login));
    write("README.md", read("README.md"));
  }
});

test("a catalog app moved to nixpkgs keeps its purpose and name", () => {
  const path = "nix/apps.nix";
  const source = read(path);
  write(path, source.replace(/^    blender #.*\n/m, "").replace("    appcleaner\n", "    appcleaner\n    blender\n"));
  try {
    expect(run().exitCode).toBe(1);
    expect(run("--write").exitCode).toBe(0);
    const nixApps = fixtureReadme().split("**Mac via Nix**")[1].split("**Mac via Homebrew**")[0];
    expect(nixApps.match(/^\| Blender \| 3D modeling and animation \|$/gm)).toHaveLength(1);
    expect(nixApps).toContain("| `android-tools` | Debug Android devices |");
    expect(run().exitCode).toBe(0);
  } finally {
    write(path, source);
    write("README.md", read("README.md"));
  }
});

test("Mac-only tool reasons survive indentation and comments even with a tool catalog entry", () => {
  const path = "nix/linux-tools.nix";
  const catalog = "scripts/readme-catalog.ts";
  const source = read(path);
  write(path, source.replace(/^    (mas = .*;)$/m, "     $1 # \"}\" is inside a comment"));
  write(catalog, read(catalog).replace("  zsh:", '  mas: "Fallback purpose",\n  zsh:'));
  try {
    expect(run().exitCode).toBe(0);
    expect(run("--write").exitCode).toBe(0);
    expect(fixtureReadme()).toContain("| `mas` (Mac) | Installs from the Mac App Store |");
    expect(fixtureReadme()).toBe(read("README.md"));
  } finally {
    write(path, source);
    write(catalog, read(catalog));
    write("README.md", read("README.md"));
  }
});

test("an unsupported Mac-only reason reports the source line", () => {
  const path = "nix/linux-tools.nix";
  const source = read(path);
  const line = source.slice(0, source.indexOf("    mas = ")).split("\n").length;
  write(path, source.replace(/^    mas = ".*";$/m, "    mas = builtins.toString 1;"));
  try {
    for (const result of [run(), run("--write")]) {
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain(`${path}:${line}`);
      expect(result.stderr.toString()).toContain("macOnly.mas");
    }
    expect(fixtureReadme()).toBe(read("README.md"));
  } finally {
    write(path, source);
    write("README.md", read("README.md"));
  }
});

test("vendor stems and login aliases share a canonical app name", () => {
  const apps = "nix/apps.nix";
  const login = "nix/login-apps.nix";
  write(apps, read(apps).replace("  user = [ ];", "  user = [\n    zoom\n  ];")
    .replace("vendor = with pkgs.dotfilesApps; [\n", "vendor = with pkgs.dotfilesApps; [\n    zoom\n"));
  write(login, read(login).replace('  "Raycast"\n', '  "Raycast"\n  "zoom.us"\n'));
  try {
    expect(run().exitCode).toBe(1);
    expect(run("--write").exitCode).toBe(0);
    const nixApps = fixtureReadme().split("**Mac via Nix**")[1].split("**Mac via Homebrew**")[0];
    const optIns = fixtureReadme().split("**Mac opt-ins**")[1].split("</details>")[0];
    expect(nixApps).toContain("| Zoom | Video meetings |");
    expect(optIns).toContain("| Zoom | Update with Nix, Start at login |");
    expect(nixApps + optIns).not.toContain("zoom.us");
    expect(run().exitCode).toBe(0);
  } finally {
    write(apps, read(apps));
    write(login, read(login));
    write("README.md", read("README.md"));
  }
});

for (const { name, change, output, diagnostic } of [
  {
    name: "a changed stage helper default",
    change: (source: string) => source.replace("default = false;", "default = true;"),
    output: "| `appUpdates` | On by default |",
  },
  {
    name: "differently indented stage options with hyphenated names",
    change: (source: string) => source.replace("stages = {", `stages = {
   extra-stage = stage "Test the shared default.";
     inline-stage = lib.mkOption { type = lib.types.bool; default = true; description = "Manual option."; };`),
    output: "| `extra-stage` | Opt-in |\n| `inline-stage` | On by default |",
  },
  {
    name: "a stage with quoted attributes and a dotted declaration",
    change: (source: string) => source.replace("  config.dotfiles.homeDirectory", `  options."dotfiles"."stages"."extra-stage" =
    lib.mkOption { "type" = lib.types.bool; "default" = true; description = "Manual option."; };
  config.dotfiles.homeDirectory`),
    output: "| `extra-stage` | On by default |",
  },
  {
    name: "an unrecognized stage option",
    change: (source: string) => source.replace("stages = {", 'stages = {\n   extra-stage = anotherHelper "Unrecognized";'),
    diagnostic: "extra-stage",
  },
  {
    name: "a stage option with a computed default",
    change: (source: string) => source.replace("default = false;", "default = cfg.someValue;"),
    diagnostic: "boolean default",
  },
  {
    name: "a stage default transformed by apply",
    change: (source: string) => source.replace("default = false;", "default = false; apply = value: !value;"),
    diagnostic: "let.stage.apply",
  },
  {
    name: "a directly declared stage transformed by apply",
    change: (source: string) => source.replace(/appUpdates = stage "([^"]+)";/,
      'appUpdates = lib.mkOption { type = lib.types.bool; default = false; apply = value: !value; description = "$1"; };'),
    diagnostic: "options.dotfiles.stages.appUpdates.apply",
  },
]) {
  test(`${name} must be reflected in README or rejected`, () => {
    const path = "nix/modules/darwin/default.nix";
    write(path, change(read(path)));
    try {
      expect(run().exitCode).toBe(1);
      const generated = run("--write");
      if (output) {
        expect(generated.exitCode).toBe(0);
        expect(fixtureReadme()).toContain(output);
        expect(run().exitCode).toBe(0);
      } else {
        expect(generated.exitCode).toBe(1);
        expect(generated.stderr.toString()).toContain(diagnostic!);
        expect(fixtureReadme()).toBe(read("README.md"));
      }
    } finally {
      write(path, read(path));
      write("README.md", read("README.md"));
    }
  });
}

test("Linux and WSL list all extra package attributes despite layout and comments", () => {
  const path = "nix/linux-tools.nix";
  const catalog = "scripts/readme-catalog.ts";
  write(path, read(path).replace("pkgs.zsh\n", `pkgs.zsh
   pkgs.rubyPackages.rouge /* ] */ # Syntax highlighter
     pkgs.tree pkgs.hello # Two tools on the same line
`));
  try {
    const missingPurpose = run("--write");
    expect(missingPurpose.exitCode).toBe(1);
    expect(missingPurpose.stderr.toString()).toContain("missing a tool purpose for rubyPackages.rouge");
    expect(fixtureReadme()).toBe(read("README.md"));
    write(catalog, read(catalog).replace('  zsh:', '  "rubyPackages.rouge": "Highlight syntax",\n  hello: "Print a greeting",\n  zsh:'));
    expect(run().exitCode).toBe(1);
    expect(run("--write").exitCode).toBe(0);
    const linuxRows = fixtureReadme().split("**Linux and WSL only**")[1].split("| Setting | Value |")[0];
    expect(linuxRows).toContain("| `rubyPackages.rouge` | Highlight syntax |\n| `tree` | Show directory trees |\n| `hello` | Print a greeting |");
    expect(run().exitCode).toBe(0);
  } finally {
    write(path, read(path));
    write(catalog, read(catalog));
    write("README.md", read("README.md"));
  }
});

test("an unrecognized contribution to Linux and WSL packages is rejected", () => {
  const path = "nix/linux-tools.nix";
  write(path, read(path).replace("++ import ./modules/agent-launchers.nix pkgs;", "++ import ./modules/agent-launchers.nix pkgs ++ [ pkgs.hello ];"));
  try {
    for (const result of [run(), run("--write")]) {
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain("nix/linux-tools.nix");
    }
    expect(fixtureReadme()).toBe(read("README.md"));
  } finally {
    write(path, read(path));
    write("README.md", read("README.md"));
  }
});

test("packages injected into the shared Linux and WSL input cannot go undocumented", () => {
  const path = "nix/linux-tools.nix";
  const source = read(path);
  write(path, source.replace("(import ./tools.nix pkgs)", "(import ./tools.nix pkgs ++ [ pkgs.hello ])"));
  try {
    for (const result of [run(), run("--write")]) {
      expect(result.exitCode).toBe(1);
      expect(result.stderr.toString()).toContain(path);
      expect(result.stderr.toString()).toContain("tools.right");
    }
    expect(fixtureReadme()).toBe(read("README.md"));
  } finally {
    write(path, source);
    write("README.md", read("README.md"));
  }
});

for (const { name, path, anchor, extra, diagnostic, output } of [
  {
    name: "an additional Mac setting on the same line", path: "nix/modules/darwin/defaults.nix",
    anchor: 'FXPreferredViewStyle = "clmv";', extra: " QuitMenuItem = true;", diagnostic: "QuitMenuItem",
  },
  {
    name: "an additional NixOS setting on the same line", path: "nix/modules/nixos/default.nix",
    anchor: "programs.fish.enable = true;", extra: " networking.nftables.enable = true;",
    diagnostic: "networking.nftables.enable",
  },
  {
    name: "an additional NixOS setting after a block comment", path: "nix/modules/nixos/default.nix",
    anchor: "programs.fish.enable = true;", extra: " /* firewall backend */ networking.nftables.enable = true;",
    diagnostic: "networking.nftables.enable",
  },
  {
    name: "an additional NixOS setting with a block comment before equals", path: nixosPath,
    anchor: `${sshDefault}\n`, extra: "  networking.nftables.enable /* backend */ = true;\n",
    diagnostic: "networking.nftables.enable",
  },
  {
    name: "an inherited NixOS setting the inventory does not recognize", path: nixosPath,
    anchor: `${sshDefault}\n`, extra: "  inherit (config) documentation;\n", diagnostic: "documentation",
  },
  {
    name: "an unsupported Nix expression in a known setting", path: nixosPath,
    anchor: "  services.openssh.settings = ", extra: "rec ",
    diagnostic: "unsupported Nix syntax",
  },
  {
    name: "a conditional wrapper around listed Finder settings", path: "nix/modules/darwin/defaults.nix",
    anchor: "    finder = ", extra: "lib.mkIf false ",
    diagnostic: "expected a literal attribute set for system.defaults.finder",
  },
  {
    name: "an additional Homebrew cask on the same line", path: ".config/homebrew/Brewfile",
    anchor: 'cask "firefox"', extra: '; cask "rectangle"', diagnostic: "rectangle",
  },
  {
    name: "an additional CLI tool before the first group", path: "nix/tools.nix",
    anchor: "pkgs: with pkgs; [\n", extra: "  dotfiles.example-cli\n", diagnostic: "example-cli",
  },
  {
    name: "an unsupported CLI expression in the Apple Silicon list", path: "nix/tools.nix",
    anchor: "  krunkit\n", extra: "  (builtins.head [ wget ])\n", diagnostic: "nix/tools.nix",
  },
  {
    name: "an additional Windows DSC script", path: "scripts/windows.winget", anchor: "resources:\n",
    extra: `  - name: Show the full path in the Explorer title bar
    type: Microsoft.DSC.Transitional/WindowsPowerShellScript
    properties:
      setScript: Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\CabinetState' -Name FullPath -Value 1
      testScript: (Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\CabinetState').FullPath -eq 1
`,
    diagnostic: "Show the full path in the Explorer title bar",
  },
  {
    name: "an additional Windows DSC resource type", path: "scripts/windows.winget", anchor: "resources:\n",
    extra: "  - name: Another registry setting\n    type: Microsoft.Windows/Registry\n    properties: { keyPath: HKCU/Software/Example }\n",
    diagnostic: "Microsoft.Windows/Registry",
  },
  {
    name: "an additional command in a known Windows DSC script", path: "scripts/windows.winget",
    anchor: " /v 'HideFileExt' /t REG_DWORD /d 0 /f\n",
    extra: "        Set-ItemProperty -Path 'HKCU:\\Software\\Example' -Name FullPath -Value 1\n",
    diagnostic: "Show hidden files and file extensions",
  },
  {
    name: "an additional Mac Finder setting", path: "nix/modules/darwin/defaults.nix", anchor: "    finder = {\n",
    extra: "      QuitMenuItem = true;\n", diagnostic: "QuitMenuItem",
  },
  {
    name: "an additional Mac defaults key", path: ".config/macos/defaults.conf", anchor: "bool  false\n",
    extra: "NSGlobalDomain  NSAutomaticSpellingCorrectionEnabled  bool  false\n",
    diagnostic: "NSAutomaticSpellingCorrectionEnabled",
  },
  {
    name: "an additional Mac idle setting", path: "nix/modules/darwin/idle.nix", anchor: "displaysleep 30\n",
    extra: "    /usr/bin/pmset -a sleep 60\n", diagnostic: "pmset -a sleep 60",
  },
  {
    name: "an additional Raycast defaults key", path: ".config/raycast/defaults.conf", anchor: "string  Bash\n",
    extra: "raycastShowInMenuBar  bool  true\n", diagnostic: "raycastShowInMenuBar",
  },
  {
    name: "an additional Nix Mac app", path: "nix/apps.nix", anchor: "  vendor = with pkgs.dotfilesApps; [\n",
    extra: "    zoom\n", output: "| Zoom | Video meetings |",
  },
  {
    name: "an additional login app with a comment", path: "nix/login-apps.nix", anchor: '  "Raycast"\n',
    extra: '  "Example Login App" # starts at login\n', output: "| Example Login App | Start at login |",
  },
  {
    name: "an additional NixOS setting", path: "nix/modules/nixos/default.nix",
    anchor: "  networking.firewall.enable = true;\n", extra: "  networking.nftables.enable = true;\n",
    diagnostic: "networking.nftables.enable",
  },
  {
    name: "an additional Homebrew cask", path: ".config/homebrew/Brewfile", anchor: 'cask "firefox"\n',
    extra: 'cask "rectangle"\n', diagnostic: "missing an app purpose for rectangle",
  },
  {
    name: "an indented Homebrew cask", path: ".config/homebrew/Brewfile", anchor: 'cask "firefox"\n',
    extra: '  cask "rectangle"\n', diagnostic: "rectangle",
  },
  {
    name: "an additional winget package", path: "scripts/windows.winget", anchor: "resources:\n",
    extra: "  - name: Example.Editor\n    type: Microsoft.WinGet/Package\n    properties: { id: Example.Editor, source: winget }\n",
    diagnostic: "missing an app purpose for Example.Editor",
  },
  {
    name: "an additional unknown AI launcher", path: "nix/modules/agent-launchers.nix", anchor: '    "codex"\n',
    extra: '    "unknown-agent"\n', diagnostic: "unknown-agent",
  },
  {
    name: "an additional agent tool after a blank line", path: "nix/tools.nix", anchor: "  ctx7\n",
    extra: "\n  dotfiles.example-agent\n", diagnostic: "missing a tool purpose for example-agent",
  },
  {
    name: "an additional Chrome extension ID", path: "nix/modules/home/darwin/chrome.nix", anchor: "extensions = [",
    extra: ' "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"', output: "`aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa`",
  },
  {
    name: "an unsupported Chrome entry alongside a valid ID", path: "nix/modules/home/darwin/chrome.nix", anchor: "extensions = [",
    extra: ' { id = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"; } chromeExtension', diagnostic: "Chrome extension",
  },
]) {
  test(`${name} must be reflected in README or rejected`, () => {
    const original = read(path);
    expect(original).toContain(anchor);
    write(path, original.replace(anchor, anchor + extra));
    try {
      expect(run().exitCode).toBe(1);
      const regenerate = run("--write");
      if (output) {
        expect(regenerate.exitCode).toBe(0);
        expect(fixtureReadme()).toContain(output);
        expect(run().exitCode).toBe(0);
      } else {
        expect(regenerate.exitCode).toBe(1);
        expect(regenerate.stderr.toString()).toContain(diagnostic!);
        expect(fixtureReadme()).toBe(read("README.md"));
      }
    } finally {
      write(path, original);
      write("README.md", read("README.md"));
    }
  });
}

test("an additional simple mapping in the selected Karabiner profile cannot be ignored", () => {
  const path = ".config/karabiner/karabiner.json";
  const original = read(path);
  const data = JSON.parse(original);
  const selected = data.profiles.find((profile: { selected?: boolean }) => profile.selected);
  selected.simple_modifications.push({ from: { key_code: "f1" }, to: [{ key_code: "f2" }] });
  write(path, JSON.stringify(data));
  try {
    expect(run().exitCode).toBe(1);
    const regenerate = run("--write");
    expect(regenerate.exitCode).toBe(0);
    expect(fixtureReadme()).toContain("`f1` → `f2`");
    expect(run().exitCode).toBe(0);
  } finally {
    write(path, original);
    write("README.md", read("README.md"));
  }
});

const cases = [
  {
    name: "Finder hidden files",
    path: "nix/modules/darwin/defaults.nix",
    line: "      AppleShowAllFiles = true;",
    changed: "      AppleShowAllFiles = false;",
    unreadable: "      AppleShowAllFiles = lib.mkIf config.programs.fish.enable true;",
    output: "| Finder hidden files | Off |",
  },
  {
    name: "winget source",
    path: "scripts/windows.winget",
    line: "    properties: { id: Google.Chrome, source: winget }",
    changed: "    properties: { id: Google.Chrome, source: msstore }",
    unreadable: "    properties: { id: Google.Chrome, source: { name: winget } }",
    output: "**Windows via `msstore`**",
  },
  {
    name: "Windows firewall",
    path: "scripts/windows.winget",
    line: "        Set-NetFirewallProfile -All -Enabled True",
    changed: "        Set-NetFirewallProfile -All -Enabled False",
    unreadable: "        Set-NetFirewallProfile -All -Enabled $Enabled",
    adjustTest: (text: string) => text.replace(".Enabled -ne 'True'", ".Enabled -ne 'False'"),
    output: "| Firewall (all networks) | Off |",
  },
  {
    name: "NixOS SSH",
    path: "nix/modules/nixos/default.nix",
    line: "  services.openssh.enable = lib.mkDefault false;",
    changed: "  services.openssh.enable = lib.mkDefault true;",
    unreadable: "  services.openssh.enable = lib.mkIf cfg.hasDesktop true;",
    output: "| SSH server | On |",
  },
  {
    name: "selected Karabiner rule",
    path: ".config/karabiner/karabiner.json",
    line: '"description": "Tap CMD to toggle Kana/Eisuu",',
    changed: '"description": "Toggle Kana/Eisuu with Command",',
    unreadable: '"description": ["Tap CMD to toggle Kana/Eisuu"],',
    output: "| Karabiner | Toggle Kana/Eisuu with Command |",
  },
  {
    name: "Windows Caps Lock mapping",
    path: "scripts/windows.winget",
    line: "/d 0000000000000000020000001D003A0000000000 /f",
    changed: "/d 0000000000000000020000001DE03A0000000000 /f",
    unreadable: "/d $CapsLockMapping /f",
    adjustTest: (text: string) => text.replace("-1D-00-3A-00-", "-1D-E0-3A-00-"),
    output: "| Caps Lock | Right Control |",
  },
  {
    name: "Windows taskbar auto-hide",
    path: "scripts/windows.winget",
    line: "        $data.param = [IntPtr]1",
    changed: "        $data.param = [IntPtr]0",
    unreadable: "        $data.param = [IntPtr]$AutoHide",
    adjustTest: (text: string) => text.replace(".ToUInt64() -band 1) -eq 1", ".ToUInt64() -band 1) -eq 0"),
    output: "| Taskbar auto-hide | Off |",
  },
  {
    name: "Windows display timeout",
    path: "scripts/windows.winget",
    line: "        if ($values[0] -eq 0 -or $values[0] -gt 1800) { powercfg /change monitor-timeout-ac 30 }",
    changed: "        if ($values[0] -eq 0 -or $values[0] -gt 2400) { powercfg /change monitor-timeout-ac 40 }",
    unreadable: "        if ($values[0] -eq 0 -or $values[0] -gt 1800) { powercfg /change monitor-timeout-ac $Minutes }",
    adjustTest: (text: string) => text.replaceAll("-gt 1800", "-gt 2400").replace("monitor-timeout-dc 30", "monitor-timeout-dc 40"),
    output: "| Display sleep | Up to 40 min |",
  },
  {
    name: "Windows lock timeout",
    path: "scripts/windows.winget",
    line: "        if ($seconds -le 0 -or $seconds -gt 1200) { Set-ItemProperty $key ScreenSaveTimeOut '1200' }",
    changed: "        if ($seconds -le 0 -or $seconds -gt 900) { Set-ItemProperty $key ScreenSaveTimeOut '900' }",
    unreadable: "        if ($seconds -le 0 -or $seconds -gt 1200) { Set-ItemProperty $key ScreenSaveTimeOut $Seconds }",
    adjustTest: (text: string) => text.replace("$seconds -le 1200 -and", "$seconds -le 900 -and"),
    output: "| Screen saver lock | Up to 15 min |",
  },
  {
    name: "Windows dark mode",
    path: "scripts/windows.winget",
    line: "'AppsUseLightTheme' /t REG_DWORD /d 0 /f",
    changed: "'AppsUseLightTheme' /t REG_DWORD /d 1 /f",
    unreadable: "'AppsUseLightTheme' /t REG_DWORD /d $LightTheme /f",
    adjustTest: (text: string) => text.replace("'AppsUseLightTheme', $null) -eq 0", "'AppsUseLightTheme', $null) -eq 1"),
    output: "| App dark mode | Off |\n| System dark mode | On |",
  },
  {
    name: "Windows keyboard repeat",
    path: "scripts/windows.winget",
    line: "'KeyboardDelay' /t REG_SZ /d 0 /f",
    changed: "'KeyboardDelay' /t REG_SZ /d 1 /f",
    unreadable: "'KeyboardDelay' /t REG_SZ /d $Delay /f",
    adjustTest: (text: string) => text
      .replace("'KeyboardDelay', $null) -eq '0'", "'KeyboardDelay', $null) -eq '1'")
      .replace("'KeyboardSpeed', $null) -eq '31'", "'KeyboardSpeed', $null) -eq '24'")
      .replace("'KeyboardSpeed' /t REG_SZ /d 31 /f", "'KeyboardSpeed' /t REG_SZ /d 24 /f"),
    output: "| Key repeat delay | 1 |\n| Key repeat rate | 24 |",
  },
];

for (const { name, path, line, changed, unreadable, adjustTest, output } of cases) {
  const original = read(path);

  test(`${name}: a changed declaration makes README stale and regeneration reads the new value`, () => {
    expect(original).toContain(line);
    const variation = original.replace(line, changed);
    write(path, adjustTest?.(variation) ?? variation);
    try {
      const check = run();
      expect(check.exitCode).toBe(1);
      expect(check.stderr.toString()).toContain("README inventory differs from the declarations");
      const regenerate = run("--write");
      expect(regenerate.stderr.toString()).toBe("");
      expect(regenerate.exitCode).toBe(0);
      expect(fixtureReadme()).toContain(output);
      expect(run().exitCode).toBe(0);
    } finally {
      write(path, original);
      write("README.md", read("README.md"));
    }
  });

  for (const [variation, replacement] of [["deleted", ""], ["unreadable", unreadable]]) {
    test(`${name}: cannot pass or regenerate README when the declaration is ${variation}`, () => {
      expect(original).toContain(line);
      const target = variation === "deleted" ? new RegExp(`^.*${RegExp.escape(line)}.*$`, "m") : line;
      write(path, original.replace(target, replacement));
      try {
        const check = run();
        expect(check.exitCode).toBe(1);
        expect(check.stderr.toString()).toContain("README inventory");
        expect(run("--write").exitCode).toBe(1);
        expect(fixtureReadme() === read("README.md")).toBe(true);
      } finally {
        write(path, original);
      }
    });
  }

  if (adjustTest) {
    test(`${name}: conflicting setScript and testScript cannot regenerate README`, () => {
      write(path, original.replace(line, changed));
      try {
        const regenerate = run("--write");
        expect(regenerate.exitCode).toBe(1);
        expect(regenerate.stderr.toString()).toContain("conflicting");
        expect(fixtureReadme() === read("README.md")).toBe(true);
      } finally {
        write(path, original);
      }
    });
  }
}

test("Karabiner output follows the selected profile and ignores other profiles", () => {
  const path = ".config/karabiner/karabiner.json";
  const original = read(path);
  const data = JSON.parse(original);
  const current = data.profiles.find((profile: { selected?: boolean }) => profile.selected);
  current.selected = false;
  data.profiles.push({
    ...current,
    selected: true,
    complex_modifications: { rules: [{ description: "Rule from newly selected profile" }] },
  });
  write(path, JSON.stringify(data));
  try {
    expect(run("--write").exitCode).toBe(0);
    expect(fixtureReadme()).toContain("| Karabiner | Rule from newly selected profile |");
    expect(fixtureReadme()).not.toContain("Tap CMD to toggle Kana/Eisuu");
  } finally {
    write(path, original);
    write("README.md", read("README.md"));
  }
});

test("the AI inventory uses product names for declared launchers", () => {
  expect(fixtureReadme()).toContain("| Claude Code | AI coding agent |\n| Codex | AI coding agent |");
  const path = "nix/modules/agent-launchers.nix";
  const original = read(path);
  write(path, original.replace('    "claude"\n', ""));
  try {
    expect(run("--write").exitCode).toBe(0);
    expect(fixtureReadme()).toContain("| Codex | AI coding agent |");
    expect(fixtureReadme()).not.toContain("| Claude Code | AI coding agent |");
  } finally {
    write(path, original);
    write("README.md", read("README.md"));
  }
});

for (const launcher of ['"unknown-agent"', "lib.optional enabled"]) {
  test(`an unmapped or nonliteral AI launcher fails the check: ${launcher}`, () => {
    const path = "nix/modules/agent-launchers.nix";
    const original = read(path);
    write(path, original.replace('"claude"', launcher));
    try {
      const regenerate = run("--write");
      expect(regenerate.exitCode).toBe(1);
      expect(regenerate.stderr.toString()).toContain("README inventory");
      expect(fixtureReadme() === read("README.md")).toBe(true);
    } finally {
      write(path, original);
    }
  });
}
