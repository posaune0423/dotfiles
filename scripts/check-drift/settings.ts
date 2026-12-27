// Declared settings come from the `defaults write` lines and the commands in
// commands.ts of an activation script: they are what a switch runs, whichever
// option declared them, and every older system generation still has its own.
import { COMMANDS } from "./commands";
import { type Finding, type Host, message } from "./host";
import { parsePlist, type Plist, sameSetting } from "./plist";

export type Setting = {
  domain: string;
  key: string;
  /** Set when only this entry of a dictionary is written. */
  entry?: string;
  currentHost: boolean;
  value: Plist;
};
export type Generation = { name: string; settings: Setting[] };

const WRITE = /^(?!\s*#).*?(?:^|[\s/])defaults\s+(-currentHost\s+)?write\s+/gm;

/** The words of one shell command, from `start` to the end of its line outside quotes. */
function shellWords(script: string, start: number): { words: string[]; end: number } {
  const words: string[] = [];
  let word: string | undefined;
  let position = start;
  for (; position < script.length; position++) {
    const character = script[position] as string;
    if (character === "\n" || character === ";" || character === "&" || character === "|") break;
    if (character === " " || character === "\t") {
      if (word !== undefined) words.push(word);
      word = undefined;
    } else if (character === "'" || character === '"') {
      const end = script.indexOf(character, position + 1);
      if (end < 0) throw new Error("a quote is not closed");
      word = (word ?? "") + script.slice(position + 1, end);
      position = end;
    } else if (character === "\\") {
      word = (word ?? "") + (script[++position] ?? "");
    } else {
      word = (word ?? "") + character;
    }
  }
  if (word !== undefined) words.push(word);
  return { words, end: position };
}

const TYPED: Record<string, (text: string) => Plist> = {
  "-string": (text) => text,
  "-int": Number,
  "-integer": Number,
  "-float": Number,
  "-bool": (text) => /^(true|yes|1)$/i.test(text),
  "-boolean": (text) => /^(true|yes|1)$/i.test(text),
};

function toSetting(words: string[], currentHost: boolean, home: string): Setting {
  const [rawDomain, key, ...rest] = words;
  if (!rawDomain || !key) throw new Error(`cannot read \`defaults write ${words.join(" ")}\``);
  const domain = /^(-g|-globalDomain|\.GlobalPreferences)$/.test(rawDomain)
    ? "NSGlobalDomain"
    : rawDomain.replace(/^~[^/]*/, home);
  const base = { domain, key, currentHost };
  const [flag, second, third] = rest;
  if (rest.length === 1 && flag !== undefined) {
    return { ...base, value: flag.trimStart().startsWith("<") ? parsePlist(flag) : flag };
  }
  if (flag === "-dict-add" && rest.length === 3 && second !== undefined && third !== undefined) {
    return { ...base, entry: second, value: third.trimStart().startsWith("<") ? parsePlist(third) : third };
  }
  const typed = TYPED[flag ?? ""];
  if (typed && rest.length === 2 && second !== undefined) return { ...base, value: typed(second) };
  throw new Error(`cannot read the value of ${domain} ${key}`);
}

const place = ({ domain, currentHost }: Setting) => (currentHost ? `${domain} (this host)` : domain);
/** How the setting is written in reports and in the not-managed list. */
export const settingName = (setting: Setting) =>
  [place(setting), setting.key, ...(setting.entry === undefined ? [] : [setting.entry])].join(" ");

/** The last write of each setting wins, as it does in the script. */
export function declaredSettings(script: string, home: string): Setting[] {
  const settings = new Map<string, Setting>();
  WRITE.lastIndex = 0;
  for (let match = WRITE.exec(script); match; match = WRITE.exec(script)) {
    const { words, end } = shellWords(script, WRITE.lastIndex);
    const setting = toSetting(words, match[1] !== undefined, home);
    settings.set(settingName(setting), setting);
    WRITE.lastIndex = end;
  }
  for (const { domain, key, write, declared } of COMMANDS) {
    for (const [, value = ""] of script.matchAll(write)) {
      const setting = { domain, key, currentHost: false, value: declared(value) };
      settings.set(settingName(setting), setting);
    }
  }
  return [...settings.values()];
}

type Live = { value: Plist | undefined } | { unreadable: string };
type LiveReader = (setting: Setting) => Promise<Live>;

/** Reads each domain once. */
export function liveSettings(host: Host): LiveReader {
  const domains = new Map<string, Promise<{ [key: string]: Plist } | string>>();

  const read = async ({ domain, currentHost }: Setting): Promise<{ [key: string]: Plist } | string> => {
    // `defaults` answers "empty" for a file it may not read, so look first.
    if (domain.startsWith("/")) {
      try {
        host.readFile(`${domain}.plist`);
      } catch (error) {
        return message(error);
      }
    }
    const output = await host.run([
      "/usr/bin/defaults",
      ...(currentHost ? ["-currentHost"] : []),
      "export",
      domain,
      "-",
    ]);
    if (!output.ok) return output.error;
    try {
      const plist = parsePlist(output.stdout);
      if (typeof plist !== "object" || Array.isArray(plist)) return "the domain is not a dictionary";
      if (Object.keys(plist).length === 0 && host.exists(`${host.home}/Library/Containers/${domain}`)) {
        return "the app keeps its settings in a container that needs Full Disk Access";
      }
      return plist;
    } catch (error) {
      return message(error);
    }
  };

  return async (setting) => {
    const command = COMMANDS.find(({ domain, key }) => domain === setting.domain && key === setting.key);
    if (command) {
      const output = await host.run(command.read);
      const value = output.ok ? command.live(output.stdout) : undefined;
      return value === undefined ? { unreadable: output.error || `unexpected answer from ${command.read[0]}` } : { value };
    }
    const id = place(setting);
    const pending = domains.get(id) ?? read(setting);
    domains.set(id, pending);
    const domain = await pending;
    if (typeof domain === "string") return { unreadable: domain };
    const value = Object.hasOwn(domain, setting.key) ? domain[setting.key] : undefined;
    if (setting.entry === undefined || value === undefined) return { value };
    if (typeof value !== "object" || Array.isArray(value)) return { unreadable: "the value is not a dictionary" };
    return { value: Object.hasOwn(value, setting.entry) ? value[setting.entry] : undefined };
  };
}

const show = (value: Plist | undefined) => {
  if (value === undefined) return "not set";
  const text = JSON.stringify(value);
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
};

/** Declared values that this Mac does not have. `running` is what the active system declared. */
export async function changedSettings(wanted: Setting[], running: Setting[], live: LiveReader): Promise<Finding[]> {
  const active = new Map(running.map((setting) => [settingName(setting), setting.value]));
  const findings = await Promise.all(
    wanted.map(async (setting): Promise<Finding[]> => {
      const name = settingName(setting);
      const item = { kind: "setting", name } as const;
      const now = await live(setting);
      if ("unreadable" in now) {
        const text = `could not check ${name}: ${now.unreadable}`;
        return [{ area: "settings", state: "unknown", text, item, overwritten: true }];
      }
      if (now.value !== undefined && sameSetting(setting.value, now.value)) return [];
      const before = active.get(name);
      const switched = before !== undefined && now.value !== undefined && sameSetting(before, now.value);
      const known = switched ? "the config changed since the last apply" : "changed outside Nix";
      const why = before === undefined ? "not declared at the last apply" : known;
      const text = `${name}: config ${show(setting.value)}, this Mac ${show(now.value)} (${why})`;
      // A key that was declared and is gone now was deleted by hand.
      const byHand = !switched && (now.value !== undefined || before !== undefined);
      return [{ area: "settings", state: "drift", text, item, overwritten: byHand }];
    }),
  );
  return findings.flat();
}

/** Settings an older generation declared, the config no longer does, and this Mac still has. */
export async function droppedSettings(
  wanted: Setting[],
  generations: Generation[],
  live: LiveReader,
): Promise<Finding[]> {
  const names = new Set(wanted.map(settingName));
  const wholeKey = (setting: Setting) => settingName({ ...setting, entry: undefined });
  const partlyKept = new Set(wanted.filter(({ entry }) => entry !== undefined).map(wholeKey));
  const kept = (setting: Setting) =>
    names.has(settingName(setting)) ||
    (setting.entry === undefined ? partlyKept.has(settingName(setting)) : names.has(wholeKey(setting)));
  const dropped = new Map<string, { setting: Setting; generation: string }>();
  // Oldest first, so the newest generation that declared it is the one named.
  for (const { name, settings } of generations) {
    for (const setting of settings) {
      if (!kept(setting)) dropped.set(settingName(setting), { setting, generation: name });
    }
  }
  const findings = await Promise.all(
    [...dropped].map(async ([name, { setting, generation }]): Promise<Finding[]> => {
      const item = { kind: "setting", name } as const;
      const now = await live(setting);
      if ("unreadable" in now) {
        return [
          { area: "dropped settings", state: "unknown", text: `could not check ${name}: ${now.unreadable}`, item },
        ];
      }
      if (now.value === undefined) return [];
      const text = `${name}: still ${show(now.value)}, last declared by generation ${generation}`;
      return [{ area: "dropped settings", state: "drift", text, item }];
    }),
  );
  return findings.flat();
}
