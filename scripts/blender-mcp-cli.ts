import { join } from "node:path";
import { inspect } from "node:util";

const usage =
  "usage: blender-mcp.ts [-h] [--dry-run] [--backup-dir BACKUP_DIR | --no-backup]\n" +
  "                      [{setup,cleanup,codex,migrate,verify}]";
const help = `${usage}

Provision Blender Lab MCP and move user-level registrations to opt-in files.

positional arguments:
  {setup,cleanup,codex,migrate,verify}

options:
  -h, --help            show this help message and exit
  --backup-dir BACKUP_DIR
  --no-backup
  --dry-run             list matching server names for migrate without writing`;

function fail(message: string): never {
  console.error(`${usage}\nblender-mcp.ts: error: ${message}`);
  process.exit(2);
}

export function options(args: string[], home: string) {
  let action: string | undefined;
  let directory: string | undefined;
  let noBackup = false;
  let dryRun = false;
  let positional = false;
  const unknown: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!positional && arg === "--") {
      positional = true;
      continue;
    }
    if (!positional && arg.startsWith("-") && arg !== "-") {
      const [flag, ...rest] = arg.split("=");
      const matched = ["--help", "--no-backup", "--backup-dir", "--dry-run"].find(
        (v) => flag.startsWith("--") && v.startsWith(flag),
      );
      if (matched === "--help" || flag === "-h") {
        if (rest.length) fail(`argument -h/--help: ignored explicit argument ${inspect(rest.join("="))}`);
        console.log(help);
        process.exit(0);
      }
      if (matched === "--dry-run") {
        if (rest.length) fail("argument --dry-run does not take a value");
        dryRun = true;
      } else if (matched === "--no-backup") {
        if (rest.length) fail(`argument --no-backup: ignored explicit argument ${inspect(rest.join("="))}`);
        if (directory !== undefined) fail("argument --no-backup: not allowed with argument --backup-dir");
        noBackup = true;
      } else if (matched === "--backup-dir") {
        if (!rest.length && (args[i + 1] === undefined || /^-./.test(args[i + 1])))
          fail("argument --backup-dir: expected one argument");
        if (noBackup) fail("argument --backup-dir: not allowed with argument --no-backup");
        directory = rest.length ? rest.join("=") : args[++i];
      } else unknown.push(arg);
    } else if (action !== undefined) unknown.push(arg);
    else if (["setup", "codex", "cleanup", "migrate", "verify"].includes(arg)) action = arg;
    else fail(`argument action: invalid choice: ${inspect(arg)} (choose from 'setup', 'cleanup', 'codex', 'migrate', 'verify')`);
  }
  if (dryRun && action !== "migrate") fail("--dry-run requires migrate");
  if (unknown.length) fail(`unrecognized arguments: ${unknown.join(" ")}`);
  const micros = Math.trunc((performance.timeOrigin + performance.now()) * 1000);
  const now = new Date(Math.floor(micros / 1000));
  const pad = (n: number) => String(n).padStart(2, "0");
  const date = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join("");
  const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join("");
  const stamp = `${date}-${time}-${String(micros % 1_000_000).padStart(6, "0")}`;
  return {
    action: action ?? "setup",
    dryRun,
    backupDir: noBackup ? undefined : (directory ?? join(home, ".dotfiles-backup", stamp)),
  };
}
