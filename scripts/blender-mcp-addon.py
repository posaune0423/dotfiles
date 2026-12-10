"""Run in background Blender to persist the Blender Lab extension preferences."""

import hashlib
import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path

import bpy

version, host, port = sys.argv[sys.argv.index("--") + 1 :]
url = "https://lab.blender.org/"
module = "bl_ext.blender_lab.mcp"
archive_hash = "a7a9da816192502e5a0a202a396444e266b47d8fc4f74ad4698048bd43040707"
prefs = bpy.context.preferences
if not prefs.system.use_online_access:
    raise RuntimeError("Enable Allow Online Access in Blender Preferences > System, save and retry.")

repos = prefs.extensions.repos
repo = next(r for r in repos if r.module == "blender_lab")
if repo.remote_url.rstrip("/") != url.rstrip("/"):
    raise RuntimeError("The blender_lab repository already uses another URL.")
directory = Path(repo.directory) / "mcp"
manifest = directory / "blender_manifest.toml"
installed = tomllib.loads(manifest.read_text()) if directory.exists() else {}
if installed and (installed["id"], installed["maintainer"]) != ("mcp", "Blender Lab"):
    raise RuntimeError("Another extension owns blender_lab/mcp.")
changed = False
if installed.get("version") != version:
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / f"mcp-{version}.zip"
        release = (
            f"https://projects.blender.org/lab/blender_mcp/releases/download/v{version}/{archive.name}"
        )
        subprocess.run(["curl", "-fsSL", "-o", str(archive), release], check=True)
        if hashlib.sha256(archive.read_bytes()).hexdigest() != archive_hash:
            raise RuntimeError("Blender Lab extension archive checksum mismatch.")
        result = bpy.ops.extensions.package_install_files(
            filepath=str(archive), repo=repo.module, enable_on_install=True
        )
        if "FINISHED" not in result:
            raise RuntimeError("Failed to install the Blender Lab extension.")
    installed = tomllib.loads(manifest.read_text())
    if (installed.get("id"), installed.get("maintainer"), installed.get("version")) != (
        "mcp",
        "Blender Lab",
        version,
    ):
        raise RuntimeError("Blender did not install the requested Blender Lab extension version.")
    changed = True
if module not in prefs.addons:
    bpy.ops.preferences.addon_enable(module=module)
    changed = True
addon = prefs.addons[module].preferences
if (addon.host, addon.port, addon.use_autostart) != (host, int(port), True):
    addon.host, addon.port, addon.use_autostart = host, int(port), True
    changed = True
if changed and "FINISHED" not in bpy.ops.wm.save_userpref():
    raise RuntimeError("Failed to save Blender preferences.")
print(f"Blender Lab MCP {version}: {addon.host}:{addon.port}, GUI auto-start={addon.use_autostart}")
