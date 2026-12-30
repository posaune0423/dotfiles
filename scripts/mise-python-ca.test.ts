import { expect, test } from "bun:test";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { manage } from "./mise-python-ca";

const version = "3.15.2";
const template = join(import.meta.dir, "mise-python-ca-hook.py");
const moduleFilename = "_dotfiles_mise_python_ca.py";
const pthFilename = "dotfiles-mise-python-ca.pth";

// Self-signed CA fixtures used only in the Python test subprocesses.
const fixedCertificate = `-----BEGIN CERTIFICATE-----
MIIBrDCCAVOgAwIBAgIUN8hsEWHHwH7gEPZwceDHoLaWPaMwCgYIKoZIzj0EAwIw
JDEiMCAGA1UEAwwZRG90ZmlsZXMgZml4dHVyZSBmaXhlZCBDQTAeFw0yNjEyMjkx
NjA1MDNaFw0zNjEyMjYxNjA1MDNaMCQxIjAgBgNVBAMMGURvdGZpbGVzIGZpeHR1
cmUgZml4ZWQgQ0EwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASVLxY3+f1DNJHm
YriLiuVECWtxuv+TGPWQq9ol+OgPTEMTMMxl+8rKUkZJqePVGyIajj1116KEMwjB
p5Algd4po2MwYTAdBgNVHQ4EFgQUxe+YwBwhOTLHxsh8+nlYoHkdXNwwHwYDVR0j
BBgwFoAUxe+YwBwhOTLHxsh8+nlYoHkdXNwwDwYDVR0TAQH/BAUwAwEB/zAOBgNV
HQ8BAf8EBAMCAQYwCgYIKoZIzj0EAwIDRwAwRAIgNonZzZzdd1BNRXJSLlFZoe+M
g9U4PB+LLucg367N5ZoCIHi9GzqJz6w5PLmxTGfMsxDcN4T+RxfDAbTldN86xk1a
-----END CERTIFICATE-----
`;
const explicitCertificate = `-----BEGIN CERTIFICATE-----
MIIBtDCCAVmgAwIBAgIUYLvbnmRowLfPuNy9bxn390tGzLYwCgYIKoZIzj0EAwIw
JzElMCMGA1UEAwwcRG90ZmlsZXMgZml4dHVyZSBleHBsaWNpdCBDQTAeFw0yNjEy
MjkxNjA1MDNaFw0zNjEyMjYxNjA1MDNaMCcxJTAjBgNVBAMMHERvdGZpbGVzIGZp
eHR1cmUgZXhwbGljaXQgQ0EwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAATAD4S0
G9bkSQn93LfdTx4hFTw/pIpdQEXjdGP8rhGyzz7FsDCmmzUnNYm70k2ZxngaDb4d
dyfwiIQrlndRd1zpo2MwYTAdBgNVHQ4EFgQUgm6nnbyyr7V7jcwrohmKPiljragw
HwYDVR0jBBgwFoAUgm6nnbyyr7V7jcwrohmKPiljragwDwYDVR0TAQH/BAUwAwEB
/zAOBgNVHQ8BAf8EBAMCAQYwCgYIKoZIzj0EAwIDSQAwRgIhAI5URaeeejfT8yYn
ylANIe8OcUl/WvAs7wS+WEjBtxPoAiEA12nh+bT0GeBlui4DHF7m+mQlCxkXHoS+
KZKqrMB4RQE=
-----END CERTIFICATE-----
`;

// Keep fallback roots controlled even on Python builds with platform-specific CA discovery.
const fixturePaths = `
def fixture_paths(context):
    cafile = os.environ.get("SSL_CERT_FILE", str(default_path)) or None
    capath = os.environ.get("SSL_CERT_DIR") or None
    if cafile or capath:
        context.load_verify_locations(cafile=cafile, capath=capath)
`;

function withInstall(run: (install: ReturnType<typeof fixture>) => void) {
  const root = mkdtempSync(join(tmpdir(), "mise-python-ca-"));
  try {
    run(fixture(realpathSync(root)));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function fixture(root: string) {
  const data = join(root, "mise");
  const installs = join(data, "installs/python");
  const base = join(installs, version);
  const stdlib = join(base, "lib/python3.15");
  const bin = join(base, "bin");
  const ssl = join(stdlib, "ssl.py");
  const sitePackages = join(stdlib, "site-packages");
  mkdirSync(sitePackages, { recursive: true });
  mkdirSync(bin);
  writeFileSync(ssl, "# original ssl\n");
  writeFileSync(join(bin, "python3.15"), Buffer.from("cffaedfe", "hex"));
  symlinkSync("python3.15", join(bin, "python3"));
  const metadata = {
    bundle: true,
    platform: "darwin",
    implementation: "cpython",
    version,
    base,
    prefix: base,
    stdlib,
    ssl,
    sitePackages,
  };
  const options = { platform: "darwin", data, probe: () => metadata };
  return {
    root, installs, data, base, stdlib, bin, ssl, sitePackages, metadata, options,
    hook: join(sitePackages, moduleFilename), pth: join(sitePackages, pthFilename),
  };
}

function venv(f: ReturnType<typeof fixture>, name: string) {
  const prefix = join(f.root, name);
  const sitePackages = join(prefix, "lib/python3.15/site-packages");
  const bin = join(prefix, "bin");
  const config = join(prefix, "pyvenv.cfg");
  const executable = join(bin, "python3");
  mkdirSync(sitePackages, { recursive: true });
  mkdirSync(bin);
  writeFileSync(config, `home = ${f.bin}\ninclude-system-site-packages = false\n`);
  symlinkSync(join(f.bin, "python3.15"), executable);
  return {
    prefix, sitePackages, config, executable,
    hook: join(sitePackages, moduleFilename), pth: join(sitePackages, pthFilename),
    startup: join(sitePackages, "sitecustomize.py"),
    target: { venv: prefix },
    options: { ...f.options, probe: () => ({ ...f.metadata, prefix, sitePackages }) },
  };
}

test("base apply is explicit and idempotent, and existing startup files remain intact", () => {
  withInstall((f) => {
    const other = join(f.installs, "3.15.3/lib/python3.15/site-packages");
    const baseStartup = join(f.sitePackages, "sitecustomize.py");
    const stdlibStartup = join(f.stdlib, "sitecustomize.py");
    mkdirSync(other, { recursive: true });
    writeFileSync(baseStartup, "# base site hook\n");
    writeFileSync(stdlibStartup, "# stdlib hook\n");
    writeFileSync(join(other, "sitecustomize.py"), "# another install\n");

    expect(manage("status", version, f.options)).toContain("absent");
    expect(manage("remove", version, f.options)).toContain("absent");
    expect(manage("apply", version, f.options)).toContain("installed");
    const inodes = [lstatSync(f.hook).ino, lstatSync(f.pth).ino];
    expect(manage("apply", version, f.options)).toContain("already installed");
    expect(manage("status", version, f.options)).toContain("installed");
    expect([lstatSync(f.hook).ino, lstatSync(f.pth).ino]).toEqual(inodes);
    expect(readFileSync(f.hook)).toEqual(readFileSync(template));
    expect(readFileSync(f.pth, "utf8")).toContain(Buffer.from(f.hook).toString("hex"));

    rmSync(f.pth);
    expect(manage("status", version, f.options)).toContain("partial");
    expect(manage("apply", version, f.options)).toContain("installed");
    expect(manage("remove", version, f.options)).toContain("removed");
    expect(manage("status", version, f.options)).toContain("absent");
    expect(readFileSync(f.ssl, "utf8")).toBe("# original ssl\n");
    expect(readFileSync(baseStartup, "utf8")).toBe("# base site hook\n");
    expect(readFileSync(stdlibStartup, "utf8")).toBe("# stdlib hook\n");
    expect(readFileSync(join(other, "sitecustomize.py"), "utf8")).toBe("# another install\n");
    expect(lstatSync(join(other, pthFilename), { throwIfNoEntry: false })).toBeUndefined();
  });
});

test("a venv target is independent of base and other venvs, with its existing startup hook preserved", () => {
  withInstall((f) => {
    const selected = venv(f, "selected ' environment");
    const other = venv(f, "other");
    writeFileSync(selected.startup, "# requires existing startup\n");
    expect(manage("apply", version, f.options)).toContain("installed");
    expect(manage("status", selected.target, selected.options)).toContain("absent");
    expect(manage("apply", selected.target, selected.options)).toContain("installed");
    expect(manage("apply", selected.target, selected.options)).toContain("already installed");
    expect(manage("status", other.target, other.options)).toContain("absent");
    expect(readFileSync(selected.pth, "utf8")).toContain(Buffer.from(selected.hook).toString("hex"));
    expect(manage("remove", version, f.options)).toContain("removed");
    expect(manage("status", selected.target, selected.options)).toContain("installed");
    expect(manage("remove", selected.target, selected.options)).toContain("removed");
    expect(manage("remove", selected.target, selected.options)).toContain("absent");
    expect(readFileSync(selected.startup, "utf8")).toBe("# requires existing startup\n");
  });
});

test("untrusted targets stop before writes", () => {
  withInstall((f) => {
    for (const invalid of ["", "latest", "/tmp/3.15.2", "../3.15.2", "3.15"]) {
      expect(() => manage("apply", invalid, f.options)).toThrow("Usage");
    }
    expect(() => manage("apply", "3.18.0", f.options)).toThrow("before 3.18");
    expect(() => manage("apply", "3.16.0", f.options)).toThrow("Expected a real directory");
    expect(() => manage("apply", version, { ...f.options, data: f.root })).toThrow("Expected a real directory");
    expect(() => manage("apply", version, { ...f.options, platform: "linux" })).toThrow("Only macOS");
    for (const metadata of [
      { ...f.metadata, base: f.root },
      { ...f.metadata, prefix: f.root },
      { ...f.metadata, sitePackages: f.root },
      { ...f.metadata, ssl: join(f.root, "other.py") },
      { ...f.metadata, platform: "linux" },
      { ...f.metadata, version: "3.15.3" },
      { ...f.metadata, implementation: "pypy" },
    ]) {
      expect(() => manage("apply", version, { ...f.options, probe: () => metadata })).toThrow("Interpreter does not match");
    }
    symlinkSync(f.base, join(f.installs, "3.15.4"));
    expect(() => manage("apply", "3.15.4", f.options)).toThrow("Expected a real directory");
    const outside = join(f.root, "foreign-python");
    writeFileSync(outside, "do not run", { mode: 0o755 });
    rmSync(join(f.bin, "python3"));
    symlinkSync(outside, join(f.bin, "python3"));
    expect(() => manage("apply", version, f.options)).toThrow("Mach-O CPython");
    rmSync(join(f.bin, "python3"));
    symlinkSync("python3.15", join(f.bin, "python3"));
    writeFileSync(f.ssl, "_dotfiles_mise_ca()\n");
    expect(() => manage("apply", version, f.options)).toThrow("previous draft");
    rmSync(f.ssl);
    expect(() => manage("apply", version, f.options)).toThrow("regular stdlib ssl.py");
    symlinkSync(outside, f.ssl);
    expect(() => manage("apply", version, f.options)).toThrow("regular stdlib ssl.py");
    expect(readFileSync(outside, "utf8")).toBe("do not run");
    expect(lstatSync(f.hook, { throwIfNoEntry: false })).toBeUndefined();
  });
});

test("a missing or untrusted CA bundle blocks apply but allows status and removal", () => {
  withInstall((f) => {
    const unavailable = { ...f.options, probe: () => ({ ...f.metadata, bundle: false }) };
    expect(() => manage("apply", version, unavailable)).toThrow("fixed Nix CA bundle");
    expect(manage("status", version, unavailable)).toContain("absent");
    expect(manage("apply", version, f.options)).toContain("installed");
    expect(manage("status", version, unavailable)).toContain("installed");
    expect(manage("remove", version, unavailable)).toContain("removed");
    expect(manage("status", version, unavailable)).toContain("absent");
  });
});

test("venv aliases, unverified interpreters and external site-packages are rejected", () => {
  withInstall((f) => {
    const selected = venv(f, "selected");
    const alias = join(f.root, "alias");
    symlinkSync(selected.prefix, alias);
    expect(() => manage("apply", { venv: alias }, selected.options)).toThrow("real directory");
    expect(() => manage("apply", { venv: "selected" }, selected.options)).toThrow("absolute");
    expect(() => manage("apply", { venv: f.base }, f.options)).toThrow("pyvenv.cfg");
    const outside = join(f.root, "fake-python");
    writeFileSync(outside, "do not run");
    rmSync(selected.executable);
    symlinkSync(outside, selected.executable);
    expect(() => manage("apply", selected.target, selected.options)).toThrow("venv interpreter");
    rmSync(selected.executable);
    symlinkSync(join(f.bin, "python3.15"), selected.executable);
    writeFileSync(selected.config, "home = /usr/bin\n");
    expect(() => manage("apply", selected.target, selected.options)).toThrow();
    writeFileSync(selected.config, `home = ${f.bin}\n`);
    rmSync(selected.sitePackages, { recursive: true });
    symlinkSync(f.sitePackages, selected.sitePackages);
    expect(() => manage("apply", selected.target, selected.options)).toThrow("Expected a real directory");
    expect(lstatSync(f.pth, { throwIfNoEntry: false })).toBeUndefined();
  });
});

test("foreign, modified and symlink startup files block changes to the whole pair", () => {
  withInstall((f) => {
    for (const [path, other] of [[f.hook, f.pth], [f.pth, f.hook]]) {
      manage("apply", version, f.options);
      const exact = readFileSync(path);
      const otherExact = readFileSync(other);
      for (const content of [Buffer.from("# foreign\n"), Buffer.concat([exact, Buffer.from("# edited\n")])]) {
        writeFileSync(path, content);
        for (const command of ["apply", "status", "remove"]) {
          expect(() => manage(command, version, f.options)).toThrow("Foreign or modified");
          expect(readFileSync(path)).toEqual(content);
          expect(readFileSync(other)).toEqual(otherExact);
        }
      }
      rmSync(path);
      const outside = join(f.root, "foreign");
      writeFileSync(outside, exact);
      symlinkSync(outside, path);
      for (const command of ["apply", "status", "remove"]) {
        expect(() => manage(command, version, f.options)).toThrow("Not a regular startup file");
        expect(lstatSync(path).isSymbolicLink()).toBe(true);
        expect(readFileSync(other)).toEqual(otherExact);
        expect(readFileSync(outside)).toEqual(exact);
      }
      rmSync(path);
      expect(manage("remove", version, f.options)).toContain("removed");
    }
  });
});

test("the .pth activates the absolute module path without hiding existing startup hooks", () => {
  withInstall((f) => {
    const selected = venv(f, "existing");
    const project = join(f.root, "project");
    mkdirSync(project);
    for (const filename of [moduleFilename, "ssl.py"]) {
      writeFileSync(join(project, filename), 'raise AssertionError("project code ran")\n');
    }
    writeFileSync(join(selected.sitePackages, "..", "sitecustomize.py"), "# Ambient startup hook\n");
    writeFileSync(join(selected.sitePackages, "sitecustomize.py"),
      "import builtins\nbuiltins.site_count = getattr(builtins, 'site_count', 0) + 1\n");
    writeFileSync(join(selected.sitePackages, "usercustomize.py"),
      "import builtins\nbuiltins.user_count = getattr(builtins, 'user_count', 0) + 1\n");
    manage("apply", selected.target, selected.options);
    const script = `
import builtins
import os
import site
import sys
from importlib.machinery import PathFinder
from pathlib import Path
${fixturePaths}
project, base, prefix, packages, module_path, matching = sys.argv[1:]
ssl_path = os.path.realpath(PathFinder.find_spec("ssl").origin)
# Keep project decoys first and the fixture startup hooks ahead of system ones.
sys.path[:0] = [project, packages, os.path.dirname(packages)]
original = sys.platform, sys.base_prefix, sys.prefix
sys.platform = "darwin"
sys.base_prefix = base
sys.prefix = prefix if matching == "yes" else base
before = dict(os.environ)
site.addsitedir(packages)
sys.platform, sys.base_prefix, sys.prefix = original
name = "_dotfiles_mise_python_ca"
if matching == "yes":
    assert sys.modules[name].__file__ == module_path
else:
    assert name not in sys.modules
assert "ssl" not in sys.modules
assert dict(os.environ) == before
site.execsitecustomize()
site.execusercustomize()
assert sys.modules["sitecustomize"].__file__ == os.path.join(packages, "sitecustomize.py")
assert sys.modules["usercustomize"].__file__ == os.path.join(packages, "usercustomize.py")
assert builtins.site_count == builtins.user_count == 1

if matching == "yes":
    # Use this interpreter's stdlib and a single CA in the temporary fixture.
    sys.path.remove(project)
    hook = sys.modules[name]
    hook._STDLIB = os.path.dirname(ssl_path)
    fixed_pem = ${JSON.stringify(fixedCertificate)}
    fixed = Path(prefix, "fixture-ca.pem")
    fixed.write_text(fixed_pem, encoding="ascii")
    hook._nix_bundle = lambda: str(fixed)
    explicit_pem = ${JSON.stringify(explicitCertificate)}
    explicit_path = Path(prefix, "explicit-ca.pem")
    explicit_path.write_text(explicit_pem, encoding="ascii")
    default_path = explicit_path

    patch_ssl = hook._patch_ssl
    def patch_with_fixture(module):
        module.SSLContext.set_default_verify_paths = fixture_paths
        patch_ssl(module)

    hook._patch_ssl = patch_with_fixture
    import ssl
    assert os.path.realpath(ssl.__file__) == ssl_path
    expected = {ssl.PEM_cert_to_DER_cert(fixed_pem)}
    for key in ("SSL_CERT_FILE", "SSL_CERT_DIR"):
        os.environ.pop(key, None)
    clean = dict(os.environ)
    assert set(ssl.create_default_context().get_ca_certs(binary_form=True)) == expected
    assert dict(os.environ) == clean

    os.environ["SSL_CERT_FILE"] = str(explicit_path)
    os.environ["SSL_CERT_DIR"] = ""
    explicit = {ssl.PEM_cert_to_DER_cert(explicit_pem)}
    assert explicit != expected
    assert set(ssl.create_default_context().get_ca_certs(binary_form=True)) == explicit
    assert os.environ["SSL_CERT_FILE"] == str(explicit_path)
    assert os.environ["SSL_CERT_DIR"] == ""
`;
    for (const matching of ["yes", "no"]) {
      const result = Bun.spawnSync([
        "python3", "-ISB", "-c", script, project, f.base, selected.prefix,
        selected.sitePackages, selected.hook, matching,
      ]);
      expect(result.stderr.toString()).toBe("");
      expect(result.exitCode).toBe(0);
    }
  });
});

test("the runtime uses only the prescribed trust, without exporting CA variables", () => {
  const testProgram = `
import os
import runpy
import ssl
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
${fixturePaths}
m = runpy.run_path(sys.argv[1])
bundle = m["_nix_bundle"]
valid = "/nix/store/" + "a" * 32 + "-ca-certificates.crt"
with patch("os.path.realpath", return_value=valid) as resolve, patch("os.path.isfile", return_value=True):
    with patch("os.stat", return_value=SimpleNamespace(st_uid=0, st_mode=0o444)):
        assert bundle() == valid
        resolve.assert_called_once_with("/etc/ssl/certs/ca-certificates.crt")
        for outside in ("/tmp/ca-certificates.crt", valid + ".bak", "/nix/store/unknown"):
            resolve.return_value = outside
            assert bundle() is None
    resolve.return_value = valid
    for entry in (SimpleNamespace(st_uid=1000, st_mode=0o444), SimpleNamespace(st_uid=0, st_mode=0o644)):
        with patch("os.stat", return_value=entry):
            assert bundle() is None
with patch("os.path.realpath", return_value=valid), patch("os.stat", side_effect=FileNotFoundError):
    assert bundle() is None

for key in ("SSL_CERT_FILE", "SSL_CERT_DIR"):
    os.environ.pop(key, None)
os.environ["NIX_SSL_CERT_FILE"] = "/tmp/arbitrary.pem"
os.environ["PIP_CERT"] = "/tmp/pip.pem"
os.environ["REQUESTS_CA_BUNDLE"] = "/tmp/requests.pem"
os.environ["CURL_CA_BUNDLE"] = "/tmp/curl.pem"
def roots():
    return set(ssl.create_default_context().get_ca_certs(binary_form=True))

with tempfile.TemporaryDirectory() as tmp:
    fixed_pem = ${JSON.stringify(fixedCertificate)}
    default_pem = ${JSON.stringify(explicitCertificate)}
    fixed = Path(tmp) / "bundle.pem"
    fixed.write_text(fixed_pem, encoding="ascii")
    default_path = Path(tmp) / "default.pem"
    default_path.write_text(default_pem, encoding="ascii")
    expected = {ssl.PEM_cert_to_DER_cert(fixed_pem)}

    ssl.SSLContext.set_default_verify_paths = fixture_paths
    before = dict(os.environ)
    stock = roots()
    stock_file = set(ssl.create_default_context(cafile=default_path).get_ca_certs(binary_form=True))
    assert stock == stock_file == {ssl.PEM_cert_to_DER_cert(default_pem)}
    assert stock != expected
    explicit = {}
    for key in ("SSL_CERT_FILE", "SSL_CERT_DIR"):
        os.environ[key] = ""
        explicit[key] = roots()
        del os.environ[key]

    runtime = m["_patch_ssl"].__globals__
    runtime["_nix_bundle"] = lambda: str(fixed)
    m["_patch_ssl"](ssl)
    assert roots() == expected
    assert dict(os.environ) == before
    assert set(ssl.create_default_context(cafile=default_path).get_ca_certs(binary_form=True)) == stock_file
    for key in explicit:
        os.environ[key] = ""
        assert roots() == explicit[key]
        assert os.environ[key] == ""
        del os.environ[key]
    runtime["_nix_bundle"] = lambda: None
    assert roots() == stock
    invalid = Path(tmp) / "invalid.pem"
    invalid.write_bytes(b"not a PEM bundle")
    runtime["_nix_bundle"] = lambda: str(invalid)
    assert roots() == stock
`;
  const result = Bun.spawnSync(["python3", "-ISB", "-c", testProgram, template]);
  expect(result.exitCode, result.stderr.toString()).toBe(0);
});
