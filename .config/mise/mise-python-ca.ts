import {
  lstatSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const start = "\n# BEGIN dotfiles mise Python CA\n";
const end = "# END dotfiles mise Python CA\n";
const fallback = `${start}# This runs when Python imports ssl, after normal startup customization.
def _dotfiles_mise_ca():
    import os
    import sys

    if sys.platform != "darwin" or os.environ.get("SSL_CERT_FILE") or os.environ.get("SSL_CERT_DIR"):
        return
    for candidate in (os.environ.get("NIX_SSL_CERT_FILE"), "/etc/ssl/certs/ca-certificates.crt"):
        if candidate and os.path.isfile(candidate):
            os.environ["SSL_CERT_FILE"] = candidate
            return


_dotfiles_mise_ca()
del _dotfiles_mise_ca
${end}`;

const command = Bun.argv[2];
if (!["apply", "status", "remove", "postinstall"].includes(command) || Bun.argv.length !== 3) {
  console.error("Usage: bun mise-python-ca.ts <apply|status|remove>");
  process.exit(2);
}

const data = Bun.env.MISE_DATA_DIR || join(Bun.env.XDG_DATA_HOME || join(homedir(), ".local/share"), "mise");
const installs = join(data, "installs");
const python = join(installs, "python");
const newlyInstalled = command === "postinstall"
  ? (JSON.parse(Bun.env.MISE_INSTALLED_TOOLS || "[]") as { backend: string; version: string }[])
    .filter(({ backend }) => backend === "core:python")
    .map(({ version }) => version)
  : undefined;

if ([installs, python].every((dir) => lstatSync(dir, { throwIfNoEntry: false })?.isDirectory())) {
  for (const version of readdirSync(python, { withFileTypes: true })) {
    if (!version.isDirectory() || (newlyInstalled && !newlyInstalled.includes(version.name))) continue;
    const lib = join(python, version.name, "lib");
    if (!lstatSync(lib, { throwIfNoEntry: false })?.isDirectory()) continue;

    for (const stdlib of readdirSync(lib, { withFileTypes: true })) {
      if (!stdlib.isDirectory() || !/^python\d+\.\d+t?$/.test(stdlib.name)) continue;
      const dir = join(lib, stdlib.name);
      const path = join(dir, "ssl.py");
      const file = lstatSync(path, { throwIfNoEntry: false });
      if (!file?.isFile()) continue;
      const source = readFileSync(path, "utf8");
      const first = source.indexOf(start);
      const last = source.indexOf(end);
      const present = first >= 0;
      if ((present && (last < first || source.indexOf(start, first + 1) >= 0)) ||
          (last >= 0 && (!present || source.indexOf(end, last + 1) >= 0))) {
        throw new Error(`${path}: damaged dotfiles CA block`);
      }

      const label = `${version.name} (${stdlib.name})`;
      if (command === "status" || (command === "remove" && !present)) {
        console.log(`${label}: ${present ? "installed" : "unpatched"}`);
        continue;
      }

      const base = present ? source.slice(0, first) + source.slice(last + end.length) : source;
      const next = command === "remove" ? base : base + fallback;
      if (next === source) {
        console.log(`${label}: already installed`);
        continue;
      }

      const temporary = mkdtempSync(join(dir, ".dotfiles-mise-ca-"));
      try {
        const replacement = join(temporary, "ssl.py");
        writeFileSync(replacement, next, { mode: file.mode & 0o777 });
        renameSync(replacement, path);
      } finally {
        rmSync(temporary, { recursive: true, force: true });
      }
      console.log(`${label}: ${command === "remove" ? "removed" : "installed"}`);
    }
  }
}
