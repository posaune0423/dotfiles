// Settings that a switch changes with a command of its own instead of `defaults`.
import type { Plist } from "./plist";

export type CommandSetting = {
  domain: string;
  key: string;
  /** The line in the activation script; its first group is the declared value. */
  write: RegExp;
  declared: (text: string) => Plist;
  read: string[];
  /** The value in the output of `read`; undefined when the output has another form. */
  live: (output: string) => Plist | undefined;
};

const FIREWALL = "/usr/libexec/ApplicationFirewall/socketfilterfw";

export const COMMANDS: CommandSetting[] = [
  {
    domain: "firewall",
    key: "enabled",
    write: /^\s*\/usr\/libexec\/ApplicationFirewall\/socketfilterfw --setglobalstate (on|off)\b/gm,
    declared: (text) => text === "on",
    read: [FIREWALL, "--getglobalstate"],
    // 2 is on and also blocks everything.
    live: (output) => {
      const state = output.match(/State = (\d)/)?.[1];
      return state === undefined ? undefined : state !== "0";
    },
  },
  {
    domain: "power",
    key: "displaysleep",
    write: /^\s*\/usr\/bin\/pmset -a displaysleep (\d+)\b/gm,
    declared: Number,
    read: ["/usr/bin/pmset", "-g", "custom"],
    // Once for battery and once for power. A Mac without a battery has one.
    live: (output) => {
      const minutes = [...output.matchAll(/^\s*displaysleep\s+(\d+)/gm)].map(([, value]) => Number(value));
      return new Set(minutes).size > 1 ? minutes.join(" and ") : minutes[0];
    },
  },
];
