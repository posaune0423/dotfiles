import { spawnSync } from "node:child_process";

// Keep strings (including docstrings) and comments opaque when locating module statements.
const tokens =
  /#[^\n]*|(?:[rRuUbBfF]{0,2})(?:"""(?:\\[\s\S]|(?!""")[\s\S])*"""|'''(?:\\[\s\S]|(?!''')[\s\S])*'''|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*')|[a-zA-Z_]\w*|\d+(?:\.\d+)?|[^\s]/g;
const closing = new Map([
  ["(", ")"],
  ["[", "]"],
  ["{", "}"],
]);

function stringLiteral(value: string | undefined) {
  const match = value && /^([ru]*)("""|'''|"|')([\s\S]*)\2$/i.exec(value);
  if (!match) return undefined;
  const text = match[3];
  if (match[1].toLowerCase().includes("r")) return text;
  return text.replace(
    /\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([0-7]{1,3})|(['"\\])|\n)/g,
    (_all, x, u, U, octal, escaped) => {
      if (escaped) return escaped;
      if (octal) return String.fromCharCode(Number.parseInt(octal, 8));
      const hex = x ?? u ?? U;
      const cp = hex && Number.parseInt(hex, 16);
      return hex && cp <= 0x10ffff ? String.fromCodePoint(cp) : "";
    },
  );
}

function hasLegacyMetadata(source: string) {
  let depth = 0;
  const stream = Array.from(source.matchAll(tokens))
    .filter((m) => !m[0].startsWith("#"))
    .map((m) => {
      const value = m[0];
      const topLevel = depth === 0 && (m.index === 0 || source[m.index - 1] === "\n");
      if (closing.has(value)) depth++;
      else if (value === ")" || value === "]" || value === "}") depth--;
      return { value, topLevel, offset: m.index };
    });
  const hasServer = stream.some(
    (t, i) =>
      t.topLevel &&
      t.value === "class" &&
      stream[i + 1]?.value === "BlenderMCPServer" &&
      [":", "("].includes(stream[i + 2]?.value),
  );
  if (!hasServer) return false;
  const start = stream.findIndex(
    (t, i) => t.topLevel && t.value === "bl_info" && stream[i + 1]?.value === "=",
  );
  if (start < 0 || stream[start + 2]?.value !== "{") return false;
  let i = start + 3;
  const peek = () => stream[i]?.value;
  // Accept literal containers in ancillary metadata (e.g. version tuples); a
  // computed field makes the dictionary ineligible just as ast.literal_eval did.
  function literal(): boolean {
    const value = stream[i++]?.value;
    if (!value) return false;
    if (value === "+" || value === "-") return /^\d+(?:\.\d+)?$/.test(stream[i++]?.value ?? "");
    const end = closing.get(value);
    if (!end) return stringLiteral(value) !== undefined || /^(?:\d+(?:\.\d+)?|True|False|None)$/.test(value);
    while (peek() !== end) {
      if (!literal()) return false;
      if (value === "{" && peek() === ":") {
        i++;
        if (!literal()) return false;
      }
      if (peek() === end) break;
      if (stream[i++]?.value !== ",") return false;
    }
    i++;
    return true;
  }
  const fields = new Map<string, string | undefined>();
  while (peek() !== "}") {
    const key = stringLiteral(stream[i++]?.value);
    if (key === undefined || stream[i++]?.value !== ":") return false;
    const first = peek();
    if (!literal()) return false;
    if (key === "name" || key === "author") fields.set(key, stringLiteral(first));
    if (peek() === "}") break;
    if (stream[i++]?.value !== ",") return false;
  }
  const rest = source
    .slice(stream[i].offset + 1)
    .split("\n", 1)[0]
    .trimStart();
  if (rest && !rest.startsWith("#") && !rest.startsWith(";")) return false;
  const name = fields.get("name");
  const author = fields.get("author");
  return (
    (name === "Blender MCP" || name === "MCP for Blender") &&
    (author === "Siddharth Ahuja" ||
      (author === "BlenderMCP" &&
        source.startsWith("# Code created by Siddharth Ahuja: www.github.com/ahujasid ")))
  );
}

export function isLegacyAddon(bytes: Buffer): boolean {
  if (!hasLegacyMetadata(bytes.toString("utf8").replace(/\r\n?/g, "\n"))) return false;
  // Parse the exact candidate bytes on stdin. Discard the AST; the module is never imported.
  const result = spawnSync("python3", ["-I", "-B", "-m", "ast", "--no-type-comments"], {
    input: bytes,
    stdio: ["pipe", "ignore", "pipe"],
    encoding: "utf8",
  });
  if (result.error) {
    if ((result.error as NodeJS.ErrnoException).code === "ENOENT")
      throw new Error("FileNotFoundError: [Errno 2] No such file or directory: 'python3'");
    throw result.error;
  }
  if (result.status === 0) return true;
  if (/^(?:SyntaxError|IndentationError|TabError):/m.test(result.stderr)) return false;
  throw new Error(result.stderr.trim().split("\n").at(-1) || "RuntimeError: Python syntax check failed");
}
