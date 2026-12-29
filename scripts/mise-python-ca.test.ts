import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("the mise Python CA fallback is scoped, reversible and respects explicit settings", () => {
  const root = mkdtempSync(join(tmpdir(), "mise-python-ca-"));
  try {
    const data = join(root, "data");
    const stdlib = join(data, "installs/python/3.14.0/lib/python3.14");
    const outside = join(root, "other-python");
    const outsideStdlib = join(outside, "lib/python3.14");
    mkdirSync(stdlib, { recursive: true });
    mkdirSync(outsideStdlib, { recursive: true });
    const source = Bun.spawnSync(["python3", "-ISB", "-c", "import ssl; print(ssl.__file__)"]);
    expect(source.exitCode, source.stderr.toString()).toBe(0);
    const original = readFileSync(source.stdout.toString().trim());
    const ssl = join(stdlib, "ssl.py");
    writeFileSync(ssl, original);
    writeFileSync(join(outsideStdlib, "ssl.py"), original);
    symlinkSync(outside, join(data, "installs/python/other"));
    const caFile = join(root, "nix.pem");
    writeFileSync(caFile, "");
    const settings = {
      HOME: root,
      PATH: process.env.PATH,
      MISE_DATA_DIR: data,
      NIX_SSL_CERT_FILE: caFile,
      PYTHONPATH: stdlib,
    };
    const installer = (command: string, env: Record<string, string> = {}) => {
      const result = Bun.spawnSync(
        [process.execPath, "--no-env-file", join(import.meta.dir, "../.config/mise/mise-python-ca.ts"), command],
        { env: { ...settings, ...env } },
      );
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout.toString();
    };
    const check = (overrides: Record<string, string>, platform = "darwin", fallbackExists?: boolean) => {
      const result = Bun.spawnSync(
        [
          "python3", "-SB", "-c",
          [
            "import os, sys",
            `sys.platform = ${JSON.stringify(platform)}`,
            ...(fallbackExists === undefined ? [] : [
              "isfile = os.path.isfile",
              `os.path.isfile = lambda path: ${fallbackExists ? "True" : "False"} if path == "/etc/ssl/certs/ca-certificates.crt" else isfile(path)`,
            ]),
            "import ssl",
            "assert ssl.__file__ == os.path.join(os.environ['PYTHONPATH'], 'ssl.py')",
            "print(os.environ.get('SSL_CERT_FILE', ''))",
            "print(os.environ.get('SSL_CERT_DIR', ''))",
            "print(*(os.environ.get(key, '') for key in ('PIP_CERT', 'REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE')))",
          ].join("\n"),
        ],
        { env: { ...settings, ...overrides } },
      );
      expect(result.exitCode, result.stderr.toString()).toBe(0);
      return result.stdout.toString().trimEnd().split("\n");
    };

    expect(check({})[0]).toBe("");
    expect(installer("status")).toContain("unpatched");
    expect(installer("apply")).toContain("installed");
    expect(installer("status")).toContain("installed");
    expect(check({})[0]).toBe(caFile);
    expect(check({ SSL_CERT_FILE: "", SSL_CERT_DIR: "" })[0]).toBe(caFile);
    expect(check({ SSL_CERT_FILE: "custom.pem" })[0]).toBe("custom.pem");
    expect(check({ SSL_CERT_DIR: "custom-dir" })).toEqual(["", "custom-dir"]);
    expect(check({ PIP_CERT: "pip", REQUESTS_CA_BUNDLE: "requests", CURL_CA_BUNDLE: "curl" }))
      .toEqual([caFile, "", "pip requests curl"]);
    expect(check({}, "linux")[0]).toBe("");
    const missing = { NIX_SSL_CERT_FILE: join(root, "missing.pem") };
    expect(check(missing, "darwin", true)[0]).toBe("/etc/ssl/certs/ca-certificates.crt");
    expect(check(missing, "darwin", false)[0]).toBe("");
    expect(readFileSync(join(outsideStdlib, "ssl.py"))).toEqual(original);

    const patched = readFileSync(ssl);
    expect(installer("apply")).toContain("already installed");
    expect(readFileSync(ssl)).toEqual(patched);
    expect(installer("remove")).toContain("removed");
    expect(installer("remove")).toContain("unpatched");
    expect(readFileSync(ssl)).toEqual(original);
    expect(check({})[0]).toBe("");

    installer("postinstall", {
      MISE_INSTALLED_TOOLS: JSON.stringify([{ backend: "core:node", version: "3.14.0" }]),
    });
    expect(check({})[0]).toBe("");
    expect(installer("postinstall", {
      MISE_INSTALLED_TOOLS: JSON.stringify([{ backend: "core:python", version: "3.14.0" }]),
    })).toContain("installed");
    expect(check({})[0]).toBe(caFile);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
