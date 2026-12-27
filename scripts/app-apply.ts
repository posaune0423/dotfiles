// Put new versions of the apps in `user` of nix/apps.nix into ~/Applications,
// as the normal user and without activating the system.
//
//   dotfiles-apps apply [--accept-new-identity <app>]
//   dotfiles-apps rollback <app>     go back one version and stay there
//   dotfiles-apps resume <app>       take updates again after a rollback
//   dotfiles-apps status
//
// Only version, URL, and SHA-256 come from GitHub. The code, the app list, and
// the team IDs are the ones of the last `just apply`, so a taken-over
// repository can offer nothing but a newer release that the same vendor signed.
// A running app is never closed or replaced; the next run tries again.
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { entryProblems, type Lock } from "./app-update-check";
import { type App, compareVersions } from "./nix-bump";

export type Config = {
  /** The apps this Mac takes, by their name in apps.json. */
  names: string[];
  /** apps.json of the last switch. */
  trusted: Lock;
  /** Where the current apps.json is. */
  lockUrl: string;
};
export type Paths = { target: string; state: string; bin: string };
export type Deps = {
  fetchText: (url: string) => Promise<string>;
  /** Builds one entry with this Mac's own recipes; returns the store path. Throws when a check fails. */
  build: (name: string, entry: App, link: string) => string;
  /** Throws unless this team signed the intact app and Apple notarized it. */
  verify: (app: string, team: string) => void;
  /** Whether `next` counts as the same app as `current` for Keychain and permissions. */
  sameIdentity: (current: string, next: string) => boolean;
  /** The version that the bundle itself names. */
  bundleVersion: (app: string) => string;
  copy: (from: string, to: string) => void;
  /** Gives everything in the bundle the current time. */
  touch: (app: string) => void;
  /** Paths of the executables that run now. */
  running: () => string[];
  notify: (message: string) => void;
  log: (message: string) => void;
};
type State = {
  applied: Record<string, App>;
  previous: Record<string, App>;
  /** Rolled back from this version; only a higher one is applied. */
  held: Record<string, string>;
  notified: Record<string, string>;
};
export type Outcome = "current" | "applied" | "waiting" | "held" | "failed";

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createApplier(config: Config, paths: Paths, deps: Deps) {
  const stateFile = join(paths.state, "state.json");
  const read = (): State => ({
    applied: {},
    previous: {},
    held: {},
    notified: {},
    ...(existsSync(stateFile) ? (JSON.parse(readFileSync(stateFile, "utf8")) as Partial<State>) : {}),
  });
  const save = (state: State) => {
    writeFileSync(`${stateFile}.new`, `${JSON.stringify(state, null, 2)}\n`);
    renameSync(`${stateFile}.new`, stateFile);
  };
  const installed = (entry: App) => join(paths.target, entry.app);
  const kept = (name: string, entry: App) => join(paths.state, "previous", name, entry.app);

  const isRunning = (app: string) => {
    if (!existsSync(app)) return false;
    const roots = [app, realpathSync(app)].map((path) => `${path}/`);
    return deps.running().some((path) => roots.some((root) => path.startsWith(root)));
  };
  /** Bundles are read-only, and a folder must be writable to move or delete it. */
  const move = (from: string, to: string) => {
    mkdirSync(dirname(to), { recursive: true });
    chmodSync(from, 0o755);
    renameSync(from, to);
    chmodSync(to, 0o555);
  };
  const remove = (path: string) => {
    if (!existsSync(path)) return;
    const unlock = (folder: string) => {
      chmodSync(folder, 0o755);
      for (const entry of readdirSync(folder, { withFileTypes: true })) if (entry.isDirectory()) unlock(join(folder, entry.name));
    };
    unlock(path);
    rmSync(path, { recursive: true });
  };
  /** The folder is read-only between runs, so an app's own updater leaves it alone. */
  const withTarget = <T>(change: () => T): T => {
    mkdirSync(paths.target, { recursive: true });
    chmodSync(paths.target, 0o755);
    try {
      return change();
    } finally {
      chmodSync(paths.target, 0o555);
    }
  };
  /** Swaps `next` in and moves the current app to `aside`; on an error the current app is put back. */
  const swap = (next: string, current: string, aside: string) =>
    withTarget(() => {
      const had = existsSync(current);
      if (had) {
        remove(aside);
        move(current, aside);
      }
      try {
        move(next, current);
      } catch (error) {
        if (had) move(aside, current);
        throw error;
      }
    });

  /** One command per run. A lock whose process is gone is taken over. */
  const locked = async <T>(work: () => Promise<T> | T): Promise<T> => {
    mkdirSync(paths.state, { recursive: true });
    const lock = join(paths.state, "lock");
    const alive = (pid: number) => {
      try {
        process.kill(pid, 0);
        return true;
      } catch {
        return false;
      }
    };
    if (existsSync(lock) && !alive(Number(readFileSync(lock, "utf8")))) rmSync(lock);
    try {
      writeFileSync(lock, String(process.pid), { flag: "wx" });
    } catch {
      throw new Error("another run is still working");
    }
    try {
      return await work();
    } finally {
      rmSync(lock, { force: true });
    }
  };

  /** Commands such as `code`. Something else with that name is left alone. */
  const linkCommands = (entry: App) => {
    for (const [name, path] of Object.entries(entry.bins ?? {})) {
      const link = join(paths.bin, name);
      const to = join(installed(entry), path);
      const present = lstatSync(link, { throwIfNoEntry: false });
      if (present?.isSymbolicLink() && readlinkSync(link) === to) continue;
      if (present) {
        deps.log(`[warn] ${link} exists already; not linking ${name}`);
        continue;
      }
      mkdirSync(paths.bin, { recursive: true });
      symlinkSync(to, link);
    }
  };

  /** The newest entry this Mac may use: the offered one if it passes, else what it already trusts. */
  const choose = (name: string, state: State, offered: Lock | undefined): { entry: App; problems: string[] } => {
    const trusted = config.trusted[name];
    if (!trusted) throw new Error("not in this system's apps.json");
    const applied = state.applied[name];
    // The team and the app name always come from the last switch.
    const known = applied && compareVersions(applied.version, trusted.version) > 0 ? { ...trusted, version: applied.version, url: applied.url, sha256: applied.sha256 } : trusted;
    if (!offered) return { entry: known, problems: [] };
    const candidate = Object.hasOwn(offered, name) ? offered[name] : undefined;
    if (typeof candidate !== "object" || candidate === null) return { entry: known, problems: ["missing from the offered lock"] };
    if (JSON.stringify(candidate) === JSON.stringify(known)) return { entry: known, problems: [] };
    const problems = entryProblems(known, candidate);
    return problems.length > 0 ? { entry: known, problems } : { entry: { ...trusted, version: candidate.version, url: candidate.url, sha256: candidate.sha256 }, problems };
  };

  const applyOne = (name: string, state: State, offered: Lock | undefined, acceptNewIdentity: boolean): Outcome => {
    const { entry, problems } = choose(name, state, offered);
    for (const problem of problems) deps.log(`[refused] ${name}: ${problem}`);
    const held = state.held[name];
    if (held && compareVersions(entry.version, held) <= 0) {
      deps.log(`[held] ${name} stays at ${state.applied[name]?.version ?? "no version"}; \`dotfiles-apps resume ${name}\` ends this`);
      return "held";
    }
    const current = installed(entry);
    const result: Outcome = problems.length > 0 ? "failed" : "current";
    // A run that was killed between the two moves of a swap.
    if (!existsSync(current) && state.applied[name] && existsSync(kept(name, entry))) withTarget(() => move(kept(name, entry), current));
    if (existsSync(current) && JSON.stringify(state.applied[name]) === JSON.stringify(entry)) return result;
    if (existsSync(current) && !state.applied[name]) throw new Error(`${current} was not put there by this command; move it away first`);

    const wait = (): Outcome => {
      deps.log(`[waiting] ${name} ${entry.version} is ready; quit the app to get it`);
      if (state.notified[name] !== entry.version) {
        deps.notify(`${entry.app.replace(/\.app$/, "")} ${entry.version.split(",")[0]} is ready. Quit the app to update it.`);
        state.notified[name] = entry.version;
        save(state);
      }
      return "waiting";
    };
    const link = join(paths.state, "build", name);
    mkdirSync(dirname(link), { recursive: true });
    const built = join(deps.build(name, entry, link), "Applications", entry.app);
    if (isRunning(current)) return wait();
    if (existsSync(current)) {
      if (compareVersions(deps.bundleVersion(current), deps.bundleVersion(built)) > 0) {
        deps.log(`[ok] ${name} updated itself past ${entry.version}; leaving it`);
        state.applied[name] = entry;
        save(state);
        return result;
      }
      if (!acceptNewIdentity && !deps.sameIdentity(current, built)) {
        throw new Error(`${entry.version} has a new identity, so macOS would ask for Keychain and permissions again; allow it with --accept-new-identity ${name}`);
      }
    }

    const staged = join(paths.state, "staging", name, entry.app);
    remove(dirname(staged));
    mkdirSync(dirname(staged), { recursive: true });
    deps.copy(built, staged);
    deps.touch(staged);
    deps.verify(staged, entry.team);
    if (isRunning(current)) return wait();
    const before = state.applied[name];
    swap(staged, current, kept(name, entry));
    state.applied[name] = entry;
    if (before) state.previous[name] = before;
    delete state.held[name];
    delete state.notified[name];
    save(state);
    rmSync(link, { force: true });
    linkCommands(entry);
    deps.log(`[applied] ${name} ${before ? `${before.version} -> ` : ""}${entry.version}`);
    return result === "failed" ? "failed" : "applied";
  };

  return {
    apply: (options: { acceptNewIdentity?: string } = {}) =>
      locked(async (): Promise<Record<string, Outcome>> => {
        if (config.names.length === 0) return {};
        const state = read();
        let offered: Lock | undefined;
        let failed = false;
        try {
          const parsed: unknown = JSON.parse(await deps.fetchText(config.lockUrl));
          if (typeof parsed !== "object" || parsed === null) throw new Error("the lock is not an object");
          offered = parsed as Lock;
        } catch (error) {
          failed = true;
          deps.log(`[fail] could not read new versions: ${message(error)}`);
        }
        const outcomes: Record<string, Outcome> = {};
        for (const name of config.names) {
          try {
            outcomes[name] = applyOne(name, state, offered, options.acceptNewIdentity === name);
          } catch (error) {
            outcomes[name] = "failed";
            deps.log(`[fail] ${name}: ${message(error)}`);
          }
          if (failed) outcomes[name] = "failed";
        }
        return outcomes;
      }),

    rollback: (name: string) =>
      locked(() => {
        const state = read();
        const [now, before] = [state.applied[name], state.previous[name]];
        if (!now || !before || !existsSync(kept(name, before))) throw new Error(`no earlier version of ${name} is kept`);
        if (isRunning(installed(now))) throw new Error(`quit ${now.app} first`);
        deps.verify(kept(name, before), before.team);
        deps.touch(kept(name, before));
        const aside = join(paths.state, "staging", name, now.app);
        swap(kept(name, before), installed(now), aside);
        state.applied[name] = before;
        delete state.previous[name];
        state.held[name] = now.version;
        save(state);
        remove(dirname(aside));
        deps.log(`[rolled back] ${name} ${now.version} -> ${before.version}; it stays there until a version above ${now.version}`);
      }),

    resume: (name: string) =>
      locked(() => {
        const state = read();
        delete state.held[name];
        save(state);
      }),

    status: () => {
      const state = read();
      return config.names.map((name) => `${name} ${state.applied[name]?.version ?? "not applied"}${state.held[name] ? ` (held below ${state.held[name]})` : ""}`);
    },
  };
}

const run = (command: string[]) => {
  const { exitCode, stdout, stderr } = Bun.spawnSync(command);
  if (exitCode !== 0) throw new Error(`${command[0]!.split("/").at(-1)}: ${stderr.toString().trim().split("\n").slice(-5).join(" / ")}`);
  return stdout.toString() + stderr.toString();
};

/** `recipes` is nix/packages/app-updates.nix and `nixpkgs` its input, both from the last switch. */
export function realDeps(recipes: string, nixpkgs: string, nix = "nix"): Deps {
  return {
    async fetchText(url) {
      const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.text();
    },
    build(name, entry, link) {
      const lock = `${link}.json`;
      writeFileSync(lock, JSON.stringify({ [name]: entry }));
      const options = ["--extra-experimental-features", "nix-command", "--max-jobs", "1", "--cores", "2"];
      run([nix, "build", ...options, "--file", recipes, "--argstr", "nixpkgs", nixpkgs, "--argstr", "lock", lock, "--argstr", "name", name, "--out-link", link]);
      return realpathSync(link);
    },
    verify(app, team) {
      const requirement = `anchor apple generic and certificate leaf[subject.OU] = "${team}" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists`;
      run(["/usr/bin/codesign", "--verify", "--deep", "--strict", `-R=${requirement}`, app]);
      // Nix downloads carry no quarantine mark, so macOS would not check this at the first start.
      const verdict = run(["/usr/sbin/spctl", "--assess", "--type", "execute", "--verbose=2", app]);
      // With Gatekeeper off, spctl accepts everything and says so in an extra field.
      if (!/^source=Notarized Developer ID$/m.test(verdict) || verdict.includes("override=")) throw new Error("spctl: Apple's notarization could not be confirmed");
    },
    sameIdentity(current, next) {
      const requirement = run(["/usr/bin/codesign", "-d", "-r-", current]).match(/^designated => (.+)$/m)?.[1];
      if (!requirement) return false;
      return Bun.spawnSync(["/usr/bin/codesign", "--verify", `-R=${requirement}`, next]).exitCode === 0;
    },
    bundleVersion: (app) => run(["/usr/bin/plutil", "-extract", "CFBundleShortVersionString", "raw", "-o", "-", join(app, "Contents", "Info.plist")]).trim(),
    copy: (from, to) => void run(["/usr/bin/ditto", from, to]),
    // Files from the Nix store date from 1970. LaunchServices compares the times of
    // a bundle and its executable to notice an upgrade, ignores times that old, and
    // can then refuse a validly signed app (nix-darwin issue 1842). This covers the
    // nested bundles too. The signature does not include times.
    touch: (app) => void run(["/usr/bin/find", app, "-exec", "/usr/bin/touch", "-h", "{}", "+"]),
    running: () => run(["/bin/ps", "-axo", "comm="]).split("\n"),
    notify(text) {
      const script = ["-e", "on run argv", "-e", 'display notification (item 1 of argv) with title "Nix apps"', "-e", "end run"];
      Bun.spawnSync(["/usr/bin/osascript", ...script, text]);
    },
    log: (text) => console.log(`${new Date().toISOString()} ${text}`),
  };
}

async function main(args: string[]) {
  const home = process.env.HOME;
  const [configFile, recipes, nixpkgs] = [process.env.DOTFILES_APPS_CONFIG, process.env.DOTFILES_APPS_RECIPES, process.env.DOTFILES_APPS_NIXPKGS];
  if (!home || !configFile || !recipes || !nixpkgs) throw new Error("run this as `dotfiles-apps`, which nix/packages/dotfiles-apps.nix builds");
  const paths = {
    target: join(home, "Applications", "Nix Apps"),
    state: join(home, ".local", "state", "dotfiles-apps"),
    bin: join(home, ".local", "bin"),
  };
  const applier = createApplier(JSON.parse(readFileSync(configFile, "utf8")) as Config, paths, realDeps(recipes, nixpkgs));
  const [command, name, value] = args;
  if (command === "apply" && (name === undefined || (name === "--accept-new-identity" && value))) {
    const outcomes = await applier.apply({ acceptNewIdentity: value });
    if (Object.values(outcomes).includes("failed")) process.exitCode = 1;
  } else if (command === "rollback" && name) await applier.rollback(name);
  else if (command === "resume" && name) await applier.resume(name);
  else if (command === "status") for (const line of applier.status()) console.log(line);
  else throw new Error("usage: dotfiles-apps apply | rollback <app> | resume <app> | status");
}

if (import.meta.main) {
  await main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(`[fail] ${message(error)}`);
    process.exit(1);
  });
}
