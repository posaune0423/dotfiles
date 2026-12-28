// Older Home Manager generations refer to these paths inside the checkout.
import { lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const names = ["settings.json", "keybindings.json"];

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

function checkPreviousGeneration(profile: string, checkout: string): boolean {
  const generations = Bun.spawnSync(["nix-env", "-p", profile, "--list-generations"]);
  if (generations.exitCode !== 0) throw new Error(generations.stderr.toString().trim());
  const rows = generations.stdout.toString().trim().split("\n");
  const current = rows.find((row) => row.trimEnd().endsWith("(current)"));
  const number = (row: string) => Number(row.trim().split(/\s+/, 1)[0]);
  if (!current) return false;
  const previous = Math.max(0, ...rows.map(number).filter((gen) => gen < number(current)));
  if (!previous) return false;

  const target = realpathSync(`${profile}-${previous}-link`);
  const closure = Bun.spawnSync(["nix-store", "--query", "--requisites", target]);
  if (closure.exitCode !== 0) throw new Error(closure.stderr.toString().trim());
  const paths = closure.stdout.toString().split("\n");
  const fileSets = paths.filter((path) => path.endsWith("-home-manager-files"));
  let needsLegacySources = false;
  for (const table of paths.filter((path) => path.endsWith("-dotfiles-links.tsv"))) {
    for (const row of readFileSync(table, "utf8").split("\n")) {
      const [destination, source] = row.split("\t");
      if (!names.some((name) => destination.endsWith(`/Cursor/User/${name}`) && source === `.vscode/${name}`)) {
        continue;
      }
      const checkouts = fileSets.flatMap((files) => legacyCheckout(files, destination, source) ?? []);
      if (!checkouts.length) throw new Error(`Could not locate the previous generation's checkout for ${destination}.`);
      for (const expected of checkouts) {
        if (expected !== checkout) throw new Error(`Run just rollback from the checkout at ${expected}. This checkout is ${checkout}.`);
      }
      needsLegacySources = true;
    }
  }
  return needsLegacySources;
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
  if (args.length === 2 && args[0] === "--profile") {
    if (checkPreviousGeneration(args[1], checkout)) prepare(checkout, false);
  } else if (args.length === 0 || (args.length === 1 && args[0] === "--dry-run")) {
    prepare(checkout, args.length === 1);
  } else {
    throw new Error("Usage: bun scripts/prepare-cursor-links.ts [--dry-run | --profile PROFILE]");
  }
} catch (error) {
  console.error(`Cursor link migration stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
