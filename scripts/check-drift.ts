// Compare this machine with the Nix config. Reads only, and needs no sudo.
//
//   bun scripts/check-drift.ts [--config <flake output>] [--profile <path of the active system>]
//   bun scripts/check-drift.ts --before-apply <built system> [--overwrite]
//
// Exit codes: 0 no drift, 1 drift, 2 something could not be checked. With
// --before-apply they are 0 go on, 1 stop, and 2 the check itself failed.
//
// Not covered: login items added in System Settings (reading them needs root).
// Linux has no settings, Homebrew, or apps to compare: the active generation, the
// clone, the machine name, and the tools of npm, mise, cargo, and uv are checked.
import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, readSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { cloneState } from "./check-drift/clone";
import { type Finding, type Host, KINDS, type Kind, message } from "./check-drift/host";
import { parseBrewfile, unmanagedItems } from "./check-drift/inventory";
import {
  changedSettings,
  declaredSettings,
  droppedSettings,
  type Generation,
  liveSettings,
} from "./check-drift/settings";

const PROFILES = "/nix/var/nix/profiles";
const RUNNING = "/run/current-system";
const TIMEOUT_MS = 30_000;

/** The result of nix/drift.nix, or of nix/drift-linux.nix without `macos`. */
export type Config = {
  checkout: string;
  system: string;
  /** null when the config does not name the machine. */
  hostName?: string | null;
  macos?: { activation: string; brewfile: string; agents: string[] };
};
export type Ignored = { kind: Kind; name: string; reason: string };
export type Inputs = {
  config: Config;
  /** Text of .config/mise/config.toml in the config. */
  miseConfig: string;
  ignored: Ignored[];
  /** The store path of the active system; undefined before the first switch. */
  runningSystem: string | undefined;
  /** Set before a switch: this system's settings are compared instead of the config's. */
  built?: string;
};
export type Report = { findings: Finding[]; scope: string };

/** The not-managed list. An entry without a reason is an error, so none is forgotten. */
export function parseIgnored(toml: string, file: string): Ignored[] {
  const { ignore = [] } = Bun.TOML.parse(toml) as { ignore?: Partial<Ignored>[] };
  return ignore.map(({ kind, name, reason }) => {
    if (!kind || !KINDS.includes(kind) || !name || !reason?.trim()) {
      throw new Error(`${file}: every [[ignore]] needs a kind (${KINDS.join(", ")}), a name, and a reason`);
    }
    return { kind, name, reason };
  });
}

const isIgnored = (ignored: Ignored[], { state, item }: Finding) =>
  state === "drift" &&
  item !== undefined &&
  ignored.some(
    ({ kind, name }) =>
      kind === item.kind && (name.endsWith("*") ? item.name.startsWith(name.slice(0, -1)) : name === item.name),
  );

/** Older systems that are still on disk, oldest first. */
function generations(host: Host): Generation[] {
  return host
    .list(PROFILES)
    .flatMap((name) => name.match(/^system-(\d+)-link$/)?.[1] ?? [])
    .sort((a, b) => Number(a) - Number(b))
    .map((name) => {
      const script = host.readFile(`${PROFILES}/system-${name}-link/activate`);
      if (script === undefined) throw new Error(`generation ${name} has no activation script`);
      return { name, settings: declaredSettings(script, host.home) };
    });
}

async function checkSettings(
  host: Host,
  activation: string,
  runningSystem: string | undefined,
  built: string | undefined,
): Promise<Report> {
  const script = built === undefined ? activation : host.readFile(`${built}/activate`);
  const wanted = script === undefined ? [] : declaredSettings(script, host.home);
  // An empty list would mean the script changed its form, not that all is well.
  if (wanted.length === 0) throw new Error("found no declared settings in the activation script");
  const runningScript = runningSystem === undefined ? undefined : host.readFile(`${runningSystem}/activate`);
  const running = runningScript === undefined ? [] : declaredSettings(runningScript, host.home);
  const live = liveSettings(host);

  let earlier: Generation[] = [];
  const dropped: Finding[] = [];
  try {
    earlier = generations(host);
    dropped.push(...(await droppedSettings(wanted, earlier, live)));
  } catch (error) {
    dropped.push({
      area: "dropped settings",
      state: "unknown",
      text: `could not check earlier generations: ${message(error)}`,
    });
  }

  const oldest = earlier[0]?.name;
  const reach =
    oldest === undefined
      ? "no earlier generation is left to look for dropped settings"
      : `dropped settings are known back to generation ${oldest}, the oldest of ${earlier.length} on disk`;
  return {
    findings: [...(await changedSettings(wanted, running, live)), ...dropped],
    scope: `${wanted.length} settings; ${reach}`,
  };
}

async function machineName(host: Host, wanted: string | null | undefined): Promise<Finding[]> {
  if (!wanted) return [];
  const { ok, stdout, error } = await host.run(["uname", "-n"]);
  if (!ok) return [{ area: "system", state: "unknown", text: `could not check the machine name: ${error}` }];
  const name = stdout.trim();
  return name === wanted
    ? []
    : [{ area: "system", state: "drift", text: `the machine is named ${name}, the config says ${wanted}` }];
}

export async function check(
  host: Host,
  { config, miseConfig, ignored, runningSystem, built }: Inputs,
): Promise<Report> {
  const { macos } = config;
  const system: Finding[] =
    built !== undefined || runningSystem === config.system
      ? []
      : [
          {
            area: "system",
            state: "drift",
            text:
              runningSystem === undefined
                ? "no system from this config is active"
                : "the active system is not the one this config builds; run `just build` and `just apply`",
          },
        ];
  const mise = Object.keys((Bun.TOML.parse(miseConfig) as { tools?: Record<string, unknown> }).tools ?? {});
  const [settings, name, clone, items] = await Promise.all([
    macos ? checkSettings(host, macos.activation, runningSystem, built) : { findings: [], scope: "no macOS settings" },
    machineName(host, config.hostName),
    cloneState(host, config.checkout),
    unmanagedItems(host, {
      macos: macos && { packages: [parseBrewfile(macos.brewfile)], agents: macos.agents },
      mise,
    }),
  ]);
  return {
    findings: [...settings.findings, ...system, ...name, ...clone, ...items].filter(
      (finding) => !isIgnored(ignored, finding),
    ),
    scope: settings.scope,
  };
}

export function exitCode({ findings }: Report): 0 | 1 | 2 {
  if (findings.some(({ state }) => state === "unknown")) return 2;
  return findings.length > 0 ? 1 : 0;
}

const isInventoryDrift = ({ area, state, item }: Finding) => area === "not in the config" && state === "drift" && item !== undefined;

export function runnerDrift(report: Report, baseline: ReadonlySet<string>): { expected: Finding[]; remaining: Report } {
  const wasPresent = (finding: Finding) => isInventoryDrift(finding) && baseline.has(finding.text);
  return {
    expected: report.findings.filter(wasPresent),
    remaining: { ...report, findings: report.findings.filter((finding) => !wasPresent(finding)) },
  };
}

export function render(report: Report): string {
  const areas = [...new Set(report.findings.map(({ area }) => area))];
  const sections = areas.map((area) => {
    const lines = report.findings
      .filter((finding) => finding.area === area)
      .map(({ state, text }) => `  [${state === "unknown" ? "not checked" : "drift"}] ${text}`);
    return `${area} (${lines.length})\n${lines.join("\n")}\n`;
  });
  const unknown = report.findings.filter(({ state }) => state === "unknown").length;
  const drift = report.findings.length - unknown;
  const result = report.findings.length === 0 ? "no drift" : `${drift} differences, ${unknown} not checked`;
  return [...sections, `${result} (${report.scope})`].join("\n");
}

export type Decision = { go: boolean; text: string };

/** Whether a switch may start. Without a terminal, `ask` is undefined. */
export function decide(
  report: Report,
  overwrite: boolean,
  ask: ((question: string) => boolean) | undefined,
  prompt = "Overwrite them?",
): Decision {
  const values = report.findings.filter(({ overwritten }) => overwritten);
  if (values.length === 0) return { go: true, text: "" };
  const list = values.map(({ text }) => `  ${text}`).join("\n");
  const text = `apply would overwrite ${values.length} settings changed outside Nix, or that could not be checked:\n${list}`;
  if (overwrite) return { go: true, text: `${text}\ncontinuing because of --overwrite` };
  if (ask === undefined) return { go: false, text: `${text}\nstopped: no terminal to ask. Pass --overwrite to go on.` };
  return ask(`${text}\n${prompt}`)
    ? { go: true, text: "" }
    : { go: false, text: "stopped. To keep a value, write it in nix/modules/darwin/defaults.nix." };
}

export function confirmSetupOverwrite(report: Report): Decision {
  const values = report.findings.filter(({ overwritten }) => overwritten);
  if (values.length === 0) return { go: true, text: "" };
  if (values.every(({ state }) => state === "unknown")) {
    return { go: false, text: "[fail] could not check existing macOS settings; resolve the reported errors and retry" };
  }
  let tty: number;
  try {
    tty = openSync("/dev/tty", "r+");
  } catch {
    return { go: false, text: "[fail] existing macOS settings need approval before overwrite; run setup from a terminal" };
  }
  try {
    return decide(report, false, (question) => {
      writeSync(tty, question);
      const reply = Buffer.alloc(256);
      return /^(y|yes)\r?\n$/i.test(reply.subarray(0, readSync(tty, reply)).toString());
    }, "Go on? [y/N] ");
  } finally {
    closeSync(tty);
  }
}

function realHost(): Host {
  const missing = (error: unknown) => ["ENOENT", "ENOTDIR"].includes((error as NodeJS.ErrnoException).code ?? "");
  return {
    home: homedir(),
    run: async (command) => {
      try {
        const child = Bun.spawn(command, {
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
          timeout: TIMEOUT_MS,
          env: { ...process.env, HOMEBREW_NO_AUTO_UPDATE: "1", HOMEBREW_NO_ANALYTICS: "1", GIT_TERMINAL_PROMPT: "0" },
        });
        const [stdout, stderr, code] = await Promise.all([
          new Response(child.stdout).text(),
          new Response(child.stderr).text(),
          child.exited,
        ]);
        const reason = child.signalCode
          ? `no answer within ${TIMEOUT_MS / 1000} seconds`
          : stderr.trim().split("\n").at(-1);
        return { ok: code === 0, stdout, error: code === 0 ? "" : reason || `${command[0]} exited with ${code}` };
      } catch (error) {
        return { ok: false, stdout: "", error: message(error) };
      }
    },
    readFile: (path) => {
      try {
        return readFileSync(path, "utf8");
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
    },
    list: (path) => {
      try {
        return readdirSync(path);
      } catch (error) {
        if (missing(error)) return [];
        throw error;
      }
    },
    exists: (path) => {
      try {
        lstatSync(path);
        return true;
      } catch (error) {
        return !missing(error);
      }
    },
  };
}

async function evaluate(host: Host, repo: string, output: string): Promise<Config> {
  const file = (name: string) => `import ${JSON.stringify(join(repo, name))}`;
  if (!output.startsWith("darwinConfigurations.")) return evaluateWith(repo, output, file("nix/drift-linux.nix"));
  const version = host.readFile(`${RUNNING}/darwin-version.json`);
  const { configurationRevision = null } =
    version === undefined ? {} : (JSON.parse(version) as { configurationRevision?: string | null });
  return evaluateWith(
    repo,
    output,
    `${file("nix/drift.nix")} { revision = ${JSON.stringify(configurationRevision)}; }`,
  );
}

async function evaluateWith(repo: string, output: string, apply: string): Promise<Config> {
  const child = Bun.spawn(
    [
      ...["nix", "--extra-experimental-features", "nix-command flakes", "eval", "--impure", "--json"],
      ...[`${repo}#${output}`, "--apply", apply],
    ],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  if ((await child.exited) !== 0) throw new Error(`cannot evaluate the config:\n${stderr.trim()}`);
  return JSON.parse(stdout) as Config;
}

const hasTerminal = () => {
  try {
    closeSync(openSync("/dev/tty", "r"));
    return process.stdin.isTTY === true;
  } catch {
    return false;
  }
};

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  const [, value] = args.splice(index, 2);
  if (value === undefined) throw new Error(`${name} needs a value`);
  return value;
}

async function main(args: string[]): Promise<number> {
  const host = realHost();
  if (args.length === 1 && args[0] === "--snapshot-runner-inventory") {
    // A fresh runner may lack mas. Only the baseline can use an empty store list.
    const runner = Bun.which("mas") ? host : {
      ...host,
      run: (command: string[]) =>
        command[0] === "mas" ? Promise.resolve({ ok: true, stdout: "", error: "" }) : host.run(command),
    };
    const findings = await unmanagedItems(runner, { macos: { packages: [], agents: [] }, mise: [] });
    for (const finding of findings.filter(({ state }) => state === "unknown")) console.error(finding.text);
    console.log(JSON.stringify(findings.filter(isInventoryDrift).map(({ text }) => text)));
    return 0;
  }
  const output = option(args, "--config") ?? "darwinConfigurations.default";
  const profile = option(args, "--profile") ?? RUNNING;
  const built = option(args, "--before-apply");
  const runnerInventory = option(args, "--expected-runner-inventory");
  const overwrite = args.includes("--overwrite");
  const confirmOverwrite = args.includes("--confirm-overwrite");
  const unknown = args.filter((arg) => !["--overwrite", "--confirm-overwrite"].includes(arg));
  if (unknown.length > 0) throw new Error(`unknown argument: ${unknown.join(" ")}`);
  if (confirmOverwrite && (overwrite || built === undefined)) {
    throw new Error("--confirm-overwrite requires --before-apply and cannot be combined with --overwrite");
  }

  const repo = process.cwd();
  const read = (path: string) => {
    const text = host.readFile(path);
    if (text === undefined) throw new Error(`${path} does not exist; run this in the dotfiles clone`);
    return text;
  };
  const shared = join(repo, "nix/unmanaged.toml");
  const local = join(host.home, ".config/dotfiles-private/unmanaged.toml");
  const report = await check(host, {
    config: await evaluate(host, repo, output),
    miseConfig: read(join(repo, ".config/mise/config.toml")),
    ignored: [...parseIgnored(read(shared), shared), ...parseIgnored(host.readFile(local) ?? "", local)],
    runningSystem: existsSync(profile) ? (await host.run(["readlink", "-f", profile])).stdout.trim() : undefined,
    ...(built === undefined ? {} : { built }),
  });
  if (runnerInventory !== undefined) {
    if (built !== undefined) throw new Error("the runner inventory applies only to a standalone check");
    const baseline: unknown = JSON.parse(read(runnerInventory));
    if (!Array.isArray(baseline) || !baseline.every((entry) => typeof entry === "string")) {
      throw new Error("the runner inventory must be an array of inventory lines");
    }
    const { expected, remaining } = runnerDrift(report, new Set<string>(baseline));
    for (const { text } of expected) console.log(`[preinstalled on runner] ${text}`);
    console.log(render(remaining));
    return exitCode(remaining);
  }
  console.log(render(report));
  if (built === undefined) return exitCode(report);
  const decision = confirmOverwrite
    ? confirmSetupOverwrite(report)
    : decide(report, overwrite, hasTerminal() ? (question) => confirm(question) : undefined);
  if (decision.text) console.log(decision.text);
  return decision.go ? 0 : 1;
}

if (import.meta.main) {
  try {
    process.exitCode = await main(process.argv.slice(2));
  } catch (error) {
    const args = process.argv.slice(2);
    const goOn = args.includes("--before-apply") && args.includes("--overwrite");
    console.error(`the drift check failed: ${message(error)}`);
    if (goOn) console.error("continuing because of --overwrite");
    process.exitCode = goOn ? 0 : 2;
  }
}
