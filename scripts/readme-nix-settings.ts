const trivia = /(?:\s+|#[^\n]*|\/\*[\s\S]*?\*\/)+/y;
const word = /^[a-zA-Z_][\w'-]*$/;
const plainToken = /\.\.?\/[\w./-]+|[a-zA-Z_][\w'-]*|\d+(?:\.\d+)?|\.\.\.|==|!=|&&|\|\||\+\+|[.{}[\]();,:=!?]/y;

// Read only the Nix forms these inventory modules use. Never evaluate the module.
export function nixSettings(
  source: string,
  path: string,
  moduleKind: "function" | "literal" | "pkgs-function" = "function",
  bindingLines?: Map<string, number>,
): Map<string, string> {
  let offset = 0;
  let tokenOffset = 0;
  const fail = (reason: string): never => {
    const line = source.slice(0, offset).split("\n").length;
    throw new Error(`README inventory has unsupported Nix syntax in ${path}:${line}: ${reason}`);
  };

  function readInterpolation(): string {
    offset += 2;
    const tokens: string[] = [];
    let depth = 0;
    for (;;) {
      const token = scan();
      if (token === "}" && depth === 0 && tokens.length) {
        return tokens.map((part, index) =>
          index && part !== "." && tokens[index - 1] !== "." ? " " + part : part).join("");
      }
      if (token === "(") depth += 1;
      if (token === ")") depth -= 1;
      if (!token || depth < 0 || ["{", "}", "=", ";", "let", "inherit", "rec"].includes(token)) {
        fail("cannot read interpolation");
      }
      tokens.push(token);
    }
  }

  function readString(): string {
    const start = offset++;
    while (offset < source.length) {
      if (source.startsWith("${", offset)) {
        readInterpolation();
      } else {
        const character = source[offset++];
        if (character === '"') return source.slice(start, offset);
        if (character === "\\") offset += 1;
      }
    }
    return fail("unterminated string");
  }

  function scan(): string {
    trivia.lastIndex = offset;
    if (trivia.test(source)) offset = trivia.lastIndex;
    tokenOffset = offset;
    if (offset === source.length) return "";
    if (source[offset] === '"' || source.startsWith("${", offset)) {
      const start = offset;
      const token = source[start] === '"' ? readString() : "${" + readInterpolation() + "}";
      tokenOffset = start;
      return token;
    }
    plainToken.lastIndex = offset;
    const token = plainToken.exec(source)?.[0];
    if (!token) return fail(`unrecognized token ${JSON.stringify(source[offset])}`);
    offset = plainToken.lastIndex;
    return token;
  }

  let next = scan();
  const peek = () => next;
  const take = () => {
    const token = next;
    next = scan();
    return token;
  };
  const expect = (token: string) => {
    if (next !== token) fail(`expected ${token}, got ${next || "end of file"}`);
    take();
  };
  const settings = new Map<string, string>();
  const record = (name: string, value: string, start: number) => {
    if (settings.has(name)) fail(`duplicate binding ${name}`);
    settings.set(name, value);
    bindingLines?.set(name, source.slice(0, start).split("\n").length);
  };
  const attribute = () => {
    const token = peek();
    if (!word.test(token) && !token.startsWith("${") && !/^"[^"\\$]+"$/.test(token)) {
      fail(`expected an attribute name, got ${next || "end of file"}`);
    }
    take();
    const unquoted = token.replace(/^"|"$/g, "");
    return word.test(unquoted) ? unquoted : token;
  };

  function bindings(end: string, scope: string) {
    while (next !== end) {
      if (peek() === "inherit") {
        take();
        if (next === "(") {
          take();
          expression(")", scope);
          expect(")");
        }
        do {
          const start = tokenOffset;
          record(scope + attribute(), "inherit", start);
        } while (peek() !== ";");
      } else {
        const start = tokenOffset;
        let name = scope + attribute();
        while (next === ".") {
          take();
          name += "." + attribute();
        }
        expect("=");
        record(name, expression(";", name + "."), start);
      }
      expect(";");
    }
    expect(end);
  }

  function expression(end: string, scope: string, allowEmpty = false): string {
    let value = "";
    let previous = "";
    while (next !== end) {
      let token = take();
      if (token === "{") {
        bindings("}", scope);
        token = "{}";
      } else if (token === "[" && moduleKind !== "function") {
        const items: string[] = [];
        let depth = 1;
        while (depth) {
          const item = take();
          if (!item) fail("unterminated list");
          if (item === "[") depth += 1;
          if (item === "]") depth -= 1;
          if (depth) items.push(item);
        }
        token = "[ " + items.join(" ") + " ]";
      } else if (token === "[" || token === "(") {
        const close = token === "[" ? "]" : ")";
        const contents = expression(close, scope, token === "[");
        expect(close);
        token += (moduleKind === "pkgs-function" && token === "(" ? contents : "") + close;
      } else if (token === "let") {
        bindings("in", scope + "let.");
      } else if (!token || ["=", ";", ",", "}", "]", ")", "...", "in", "inherit", "rec", "with", "assert",
        "if", "then", "else"].includes(token)) {
        fail(`unexpected ${token || "end of file"} in expression`);
      }
      if (value && token !== "." && previous !== ".") value += " ";
      value += token;
      previous = token;
    }
    if (!value && !allowEmpty) fail("missing expression");
    return value;
  }

  if (moduleKind === "function") {
    expect("{");
    while (peek() !== "}") {
      if (!word.test(next) && next !== "...") fail("expected a module argument");
      if (take() === "..." || next === "}") break;
      expect(",");
    }
    expect("}");
    expect(":");
  } else if (moduleKind === "pkgs-function") {
    expect("pkgs");
    expect(":");
  }
  if (next === "let") {
    take();
    bindings("in", "let.");
  }
  expect("{");
  bindings("}", "");
  if (next) fail("expected end of module");
  return settings;
}
