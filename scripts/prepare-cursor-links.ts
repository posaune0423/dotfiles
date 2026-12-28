// Older Home Manager generations refer to these paths inside the checkout.
import { accessSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const names = ["settings.json", "keybindings.json"];
const isLegacySource = (source: string) => names.some((name) => source === `.vscode/${name}`);

function legacyCheckout(files: string, destination: string, source: string): string | undefined {
  let path = join(files, destination);
  const visited = new Set<string>();
  while (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink() && !visited.has(path)) {
    visited.add(path);
    path = resolve(dirname(path), readlinkSync(path));
    if (!path.startsWith("/nix/store/")) {
      const suffix = "/" + source;
      if (path.endsWith(suffix)) return realpathSync(path.slice(0, -suffix.length));
      return undefined;
    }
  }
}

function checkLegacyLinks(target: string, checkout: string): boolean {
  const closure = Bun.spawnSync(["nix-store", "--query", "--requisites", target]);
  if (closure.exitCode !== 0) throw new Error(closure.stderr.toString().trim());
  const paths = closure.stdout.toString().split("\n");
  const fileSets = paths.filter((path) => path.endsWith("-home-manager-files"));
  let needsLegacySources = false;
  for (const table of paths.filter((path) => path.endsWith("-dotfiles-links.tsv"))) {
    const links = readFileSync(table, "utf8").split("\n").filter(Boolean).map((row) => row.split("\t"));
    const legacy = links.filter(([, source]) => isLegacySource(source));
    if (!legacy.length) continue;
    for (const [destination, source] of legacy) {
      const checkouts = fileSets.flatMap((files) => legacyCheckout(files, destination, source) ?? []);
      if (!checkouts.length) throw new Error(`Could not locate the previous generation's checkout for ${destination}.`);
      for (const expected of checkouts) {
        if (expected !== checkout) throw new Error(`Run just rollback from the checkout at ${expected}. This checkout is ${checkout}.`);
      }
    }
    const home = process.env.HOME;
    if (!home) throw new Error("HOME is required to check the old generation's links.");
    for (const [destination, source] of links) {
      if (!isLegacySource(source) && !existsSync(join(checkout, source))) {
        throw new Error(`The old generation needs ${source} in ${checkout} for ${destination}.`);
      }
      const path = join(home, destination);
      const file = lstatSync(path, { throwIfNoEntry: false });
      if (file) {
        const link = file.isSymbolicLink() ? readlinkSync(path) : "";
        const managed = /^\/nix\/store\/[^/]+-home-manager-files\/(.*)$/.exec(link);
        if (isLegacySource(source) && link === join(checkout, ".config", "cursor", source.slice(".vscode/".length))) {
          if (!destination.includes("/Cursor/User/")) {
            throw new Error(`${path} conflicts with the old generation. Kept it unchanged.`);
          }
          throw new Error(`${path} is a direct recovery link. Run just build and just apply to restore its Home Manager link, then retry just rollback.`);
        }
        if (link !== join(checkout, source) && managed?.[1] !== destination) {
          throw new Error(`${path} conflicts with the old generation. Kept it unchanged.`);
        }
      }
    }
    needsLegacySources = true;
  }
  return needsLegacySources;
}

function currentLink(profile: string) {
  return resolve(dirname(profile), readlinkSync(profile));
}

function checkProfile(profile: string, link: string, target: string) {
  if (currentLink(profile) !== link || realpathSync(link) !== target) {
    throw new Error(`The rollback profile changed at ${profile}. Retry just rollback.`);
  }
}

function run(command: string[]) {
  const result = Bun.spawnSync(command, { stdin: "inherit", stdout: "inherit", stderr: "inherit" });
  if (result.exitCode !== 0) throw new Error(`${command[0]} failed (${result.exitCode ?? result.signalCode}).`);
}

// Hold the same lock through activation on all supported platforms. Standalone
// Nix commands do not take this lock, so compare both generation links at the switch.
const switchAndActivate = `
set -eu
profile=$1 current=$2 current_target=$3 previous=$4 target=$5 generation=$6 activate=$7
shift 7
lock="$profile.dotfiles-rollback-lock"
if ! mkdir "$lock"; then
  echo "Cannot lock rollback at $lock. Check for another rollback before removing a stale lock." >&2
  exit 1
fi
trap 'rmdir "$lock"' EXIT
trap 'exit 1' HUP INT TERM
check_profile() {
  actual=$(readlink "$profile") || actual=
  case "$actual" in /*) ;; *) actual="$(dirname "$profile")/$actual" ;; esac
  if [ "$actual" != "$1" ] || [ "$(readlink -f "$profile")" != "$2" ]; then
    echo "The rollback profile changed at $profile. Retry just rollback." >&2
    exit 1
  fi
}
check_profile "$current" "$current_target"
if [ "$(readlink -f "$previous")" != "$target" ]; then
  echo "Generation $generation changed before rollback." >&2
  exit 1
fi
nix-env -p "$profile" --switch-generation "$generation"
check_profile "$previous" "$target"
"$activate" "$@"
`;

function rollback(profilePath: string, mode: string, checkout: string) {
  const profile = resolve(profilePath);
  const current = currentLink(profile);
  const currentTarget = realpathSync(current);
  const generations = Bun.spawnSync(["nix-env", "-p", profile, "--list-generations"]);
  if (generations.exitCode !== 0) throw new Error(generations.stderr.toString().trim());
  const rows = generations.stdout.toString().trim().split("\n");
  const number = (row: string) => Number(row.trim().split(/\s+/, 1)[0]);
  const active = rows.find((row) => row.trimEnd().endsWith("(current)"));
  if (!active || current !== `${profile}-${number(active)}-link`) {
    throw new Error(`The rollback profile changed at ${profile}. Retry just rollback.`);
  }
  const previous = Math.max(0, ...rows.map(number).filter((gen) => gen < number(active)));
  if (!previous) throw new Error(`No previous generation at ${profile}.`);

  const previousLink = `${profile}-${previous}-link`;
  const target = realpathSync(previousLink);
  const activate = join(target, mode === "nixos" ? "bin/switch-to-configuration" : "activate");
  accessSync(activate, constants.X_OK);
  const needsLegacySources = checkLegacyLinks(target, checkout);
  checkProfile(profile, current, currentTarget);
  const privilege = mode === "home" ? [] : ["sudo", "-n"];
  if (privilege.length) {
    run(["sudo", "-v"]);
    checkProfile(profile, current, currentTarget);
    if (needsLegacySources) checkLegacyLinks(target, checkout);
  }
  if (needsLegacySources) prepare(checkout, false);

  // Driver 1 activates the selected Home Manager generation without adding one.
  const args = mode === "nixos" ? ["switch"] : mode === "home" ? ["--driver-version", "1"] : [];
  run([...privilege, "/bin/sh", "-c", switchAndActivate, "rollback", profile, current, currentTarget,
    previousLink, target, String(previous), activate, ...args]);
}

function prepare(checkout: string, dryRun: boolean) {
  const legacyDir = join(checkout, ".vscode");
  const directory = lstatSync(legacyDir, { throwIfNoEntry: false });
  if (directory && !directory.isDirectory()) throw new Error(`${legacyDir} is not a directory. Kept it unchanged.`);

  const missing = names.flatMap((name) => {
    const source = join(checkout, ".config", "cursor", name);
    if (realpathSync(source) !== source || !lstatSync(source).isFile()) {
      throw new Error(`Expected a file in the checkout at ${source}`);
    }
    const destination = join(legacyDir, name);
    const relativeSource = `../.config/cursor/${name}`;
    const entry = lstatSync(destination, { throwIfNoEntry: false });
    if (!entry) return [{ destination, relativeSource }];
    if (entry.isSymbolicLink() && readlinkSync(destination) === relativeSource) return [];
    throw new Error(`${destination} already exists. Kept it unchanged. Resolve the conflict before trying again.`);
  });

  if (!dryRun && !directory) mkdirSync(legacyDir);
  for (const { destination, relativeSource } of missing) {
    if (!dryRun) symlinkSync(relativeSource, destination);
    console.log(`${dryRun ? "Would link" : "Linked"} ${destination} -> ${relativeSource}`);
  }
}

try {
  const args = process.argv.slice(2);
  const checkout = realpathSync(process.cwd());
  if (args.length === 3 && args[0] === "--rollback" && ["darwin", "nixos", "home"].includes(args[2])) {
    rollback(args[1], args[2], checkout);
  } else if (args.length === 0 || (args.length === 1 && args[0] === "--dry-run")) {
    prepare(checkout, args.length === 1);
  } else {
    throw new Error("Usage: bun scripts/prepare-cursor-links.ts [--dry-run | --rollback PROFILE darwin|nixos|home]");
  }
} catch (error) {
  console.error(`Cursor link migration stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
