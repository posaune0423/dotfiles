/** A value in a property list. Dates and binary data stay text. */
export type Plist = string | number | boolean | Plist[] | { [key: string]: Plist };

const TOKEN = /<(\/?)([a-z]+)\s*(\/?)>|([^<]+)|<[^>]*>/g;
const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

const decodeEntities = (text: string) =>
  text.replace(/&(#x?)?([0-9a-zA-Z]+);/g, (whole, code: string | undefined, name: string) => {
    if (code) return String.fromCodePoint(Number.parseInt(name, code === "#x" ? 16 : 10));
    return ENTITIES[name] ?? whole;
  });

/** Parses the XML form that `defaults export` prints and nix-darwin writes. Throws on anything else. */
export function parsePlist(xml: string): Plist {
  const body = xml.replace(/<\?.*?\?>|<!DOCTYPE[^>]*>|<!--.*?-->|<\/?plist[^>]*>/gs, "");
  // Spaces between elements mean nothing; as the whole of a string they are its value.
  const tokens = [...body.matchAll(TOKEN)].filter(
    ([whole], index, all) => whole.trim() !== "" || /^<(string|key)>$/.test(all[index - 1]?.[0] ?? ""),
  );
  let position = 0;

  const text = (tag: string): string => {
    const token = tokens[position++];
    if (token?.[4] === undefined) {
      if (token?.[1] === "/" && token[2] === tag) return "";
      throw new Error(`unexpected content in <${tag}>`);
    }
    const end = tokens[position++];
    if (end?.[1] !== "/" || end[2] !== tag) throw new Error(`<${tag}> is not closed`);
    return decodeEntities(token[4]);
  };
  const atEnd = (tag: string): boolean => {
    const token = tokens[position];
    if (!token) throw new Error(`<${tag}> is not closed`);
    if (token[1] !== "/" || token[2] !== tag) return false;
    position++;
    return true;
  };

  const value = (): Plist => {
    const token = tokens[position++];
    const [, closing, tag, empty] = token ?? [];
    if (!tag || closing) throw new Error("not a property list");
    switch (tag) {
      case "true":
      case "false":
        if (!empty) text(tag);
        return tag === "true";
      case "string":
      case "date":
        return empty ? "" : text(tag);
      case "data":
        return empty ? "" : text(tag).replace(/\s/g, "");
      case "integer":
      case "real": {
        const number = Number(text(tag));
        if (Number.isNaN(number)) throw new Error(`<${tag}> is not a number`);
        return number;
      }
      case "array": {
        const items: Plist[] = [];
        while (!empty && !atEnd(tag)) items.push(value());
        return items;
      }
      case "dict": {
        const entries: [string, Plist][] = [];
        while (!empty && !atEnd(tag)) {
          if (tokens[position++]?.[2] !== "key") throw new Error("<dict> has a value without a key");
          entries.push([text("key"), value()]);
        }
        return Object.fromEntries(entries);
      }
      default:
        throw new Error(`unknown element <${tag}>`);
    }
  };

  const result = value();
  if (position !== tokens.length) throw new Error("more than one value");
  return result;
}

const asNumber = (value: Plist): number | undefined => {
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "number") return value;
  if (typeof value !== "string" || value.trim() === "") return undefined;
  if (/^(true|yes)$/i.test(value)) return 1;
  if (/^(false|no)$/i.test(value)) return 0;
  const number = Number(value);
  return Number.isNaN(number) ? undefined : number;
};

const isDict = (value: Plist): value is { [key: string]: Plist } => typeof value === "object" && !Array.isArray(value);

/**
 * Whether macOS treats both as the same setting. Apps store true as 1 and a
 * float as a nearby one or as text, and read all of these alike.
 */
export function sameSetting(declared: Plist, live: Plist): boolean {
  if (Array.isArray(declared) || Array.isArray(live)) {
    return (
      Array.isArray(declared) &&
      Array.isArray(live) &&
      declared.length === live.length &&
      declared.every((item, index) => sameSetting(item, live[index] as Plist))
    );
  }
  if (isDict(declared) || isDict(live)) {
    if (!isDict(declared) || !isDict(live)) return false;
    const keys = Object.keys(declared);
    return (
      keys.length === Object.keys(live).length &&
      keys.every((key) => Object.hasOwn(live, key) && sameSetting(declared[key] as Plist, live[key] as Plist))
    );
  }
  if (typeof declared === "string" && typeof live === "string") return declared === live;
  const [a, b] = [asNumber(declared), asNumber(live)];
  return a !== undefined && b !== undefined && Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));
}
