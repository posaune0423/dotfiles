export type Output = { ok: boolean; stdout: string; error: string };

/** Everything the check reads from this Mac, so tests can replace it. It has no way to write. */
export type Host = {
  home: string;
  run: (command: string[]) => Promise<Output>;
  /** undefined when there is no such file; throws when it exists but cannot be read. */
  readFile: (path: string) => string | undefined;
  /** Names in a folder; empty when there is no such folder; throws when it cannot be read. */
  list: (path: string) => string[];
  exists: (path: string) => boolean;
};

export const KINDS = ["setting", "app", "agent", "brew", "npm", "mise", "cargo", "uv"] as const;
export type Kind = (typeof KINDS)[number];

export type Finding = {
  area: "settings" | "dropped settings" | "system" | "clone" | "not in the config";
  /** `unknown` means the check could not look, which is never the same as no drift. */
  state: "drift" | "unknown";
  text: string;
  /** What an entry of the not-managed list matches. */
  item?: { kind: Kind; name: string };
  /** A switch would replace a value that no switch has written. */
  overwritten?: boolean;
};

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
