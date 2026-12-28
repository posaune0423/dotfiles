// Older Home Manager generations refer to these paths inside the checkout.
import { lstatSync, mkdirSync, readFileSync, readlinkSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";

const names = ["settings.json", "keybindings.json"];

function needsLegacySources(profile: string): boolean {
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
  return closure.stdout.toString().split("\n").filter((path) => path.endsWith("-dotfiles-links.tsv"))
    .some((table) => readFileSync(table, "utf8").split("\n").some((row) => {
      const [destination, source] = row.split("\t");
      return names.some((name) => destination.endsWith(`/Cursor/User/${name}`) && source === `.vscode/${name}`);
    }));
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
  if (args.length === 2 && args[0] === "--profile") {
    if (needsLegacySources(args[1])) prepare(process.cwd(), false);
  } else if (args.length === 0 || (args.length === 1 && args[0] === "--dry-run")) {
    prepare(process.cwd(), args.length === 1);
  } else {
    throw new Error("Usage: bun scripts/prepare-cursor-links.ts [--dry-run | --profile PROFILE]");
  }
} catch (error) {
  console.error(`Cursor link migration stopped: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}
