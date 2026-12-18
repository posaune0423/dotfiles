// JSON.parse supplies the original token to the reviver. Keep number tokens as raw
// JSON so writing an unrelated MCP entry cannot round an integer or overflow a float.
export function readClientJson(bytes: Buffer) {
  const first = bytes[0];
  // Like Python's json.loads(bytes), accept UTF-16 and UTF-32 with or without a BOM.
  const utf32le = bytes.length >= 4 && bytes[2] === 0 && bytes[3] === 0;
  const utf32be = bytes.length >= 4 && first === 0 && bytes[1] === 0;
  const utf16le = first === 0xff || (bytes.length >= 2 && bytes[1] === 0);
  const utf16be = first === 0xfe || first === 0;
  let source: string;
  if (utf32le || utf32be) {
    const codepoints: string[] = [];
    for (let i = 0; i < bytes.length; i += 4) {
      const value = utf32le ? bytes.readUInt32LE(i) : bytes.readUInt32BE(i);
      if (i !== 0 || value !== 0xfeff) codepoints.push(String.fromCodePoint(value));
    }
    source = codepoints.join("");
  } else {
    source = new TextDecoder(utf16le ? "utf-16le" : utf16be ? "utf-16be" : "utf-8", { fatal: true }).decode(
      bytes,
    );
  }
  return JSON.parse(source, (_key, value, context) =>
    typeof value === "number" ? JSON.rawJSON(context.source) : value,
  );
}
