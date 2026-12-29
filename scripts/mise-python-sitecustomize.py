"""Use the fixed Nix CA bundle for default Python TLS contexts on macOS."""

import os
import sys

_CA_FILE = "/etc/ssl/certs/ca-certificates.crt"
_NIX_HASH_CHARS = frozenset("0123456789abcdfghijklmnpqrsvwxyz")
_STDLIB = os.path.dirname(os.path.realpath(__file__)) if __name__ == "sitecustomize" else None


def _nix_bundle():
    try:
        path = os.path.realpath(_CA_FILE, strict=True)
        name = os.path.basename(path)
        prefix, _, suffix = name.partition("-")
        if (os.path.dirname(path) != "/nix/store" or suffix != "ca-certificates.crt"
                or len(prefix) != 32 or not set(prefix) <= _NIX_HASH_CHARS):
            return None
        stat = os.stat(path)
        if stat.st_uid == 0 and not stat.st_mode & 0o222 and os.path.isfile(path):
            return path
    except OSError:
        pass
    return None


def _bundle_is_usable(ssl, path):
    # Validate on a fresh context before adding anything to the caller's store.
    try:
        probe = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        probe.load_verify_locations(cafile=path)
        return probe.cert_store_stats()["x509_ca"] > 0
    except OSError:
        return False


def _patch_ssl(ssl):
    original = ssl.SSLContext.set_default_verify_paths
    validated_path = None

    def set_default_verify_paths(context):
        nonlocal validated_path
        if "SSL_CERT_FILE" not in os.environ and "SSL_CERT_DIR" not in os.environ:
            path = _nix_bundle()
            if path and (path == validated_path or _bundle_is_usable(ssl, path)):
                validated_path = path
                try:
                    return context.load_verify_locations(cafile=path)
                except OSError:
                    # A new Nix generation or garbage collection can remove the old path.
                    pass
        return original(context)

    ssl.SSLContext.set_default_verify_paths = set_default_verify_paths


def _is_base_ssl(spec):
    return bool(spec and spec.origin and os.path.realpath(spec.origin) == os.path.join(_STDLIB, "ssl.py"))


def _configure():
    from _frozen_importlib_external import PathFinder, SourceFileLoader

    if "ssl" in sys.modules:
        ssl = sys.modules["ssl"]
        if _is_base_ssl(ssl.__spec__):
            _patch_ssl(ssl)
        return

    class Loader(SourceFileLoader):
        def exec_module(self, module):
            super().exec_module(module)
            _patch_ssl(module)

    class Finder:
        @staticmethod
        def find_spec(fullname, path=None, target=None):
            if fullname != "ssl":
                return None
            spec = PathFinder.find_spec(fullname, path, target)
            if _is_base_ssl(spec) and type(spec.loader) is SourceFileLoader:
                spec.loader = Loader(spec.loader.name, spec.loader.path)
                return spec
            return None

    # Do not import ssl eagerly: PYTHONPATH can name a project's ssl.py.
    if PathFinder in sys.meta_path:
        sys.meta_path.insert(sys.meta_path.index(PathFinder), Finder())


if __name__ == "sitecustomize" and sys.platform == "darwin":
    _configure()
