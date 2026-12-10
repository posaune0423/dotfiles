# /// script
# requires-python = ">=3.11"
# dependencies = ["tomlkit==0.13.3"]
# ///
"""Provision Blender Lab MCP and merge its entry into installed clients."""

import argparse
import ast
import json
import os
import shutil
import stat
import subprocess
import tempfile
from copy import deepcopy
from datetime import datetime
from pathlib import Path

import tomlkit

HOME = Path.home()
SUPPORT = HOME / "Library/Application Support"
VERSION = "1.0.3"
GIT = "https://projects.blender.org/lab/blender_mcp.git"
HOST = "127.0.0.1"
PORT = "9876"


def cleanup():
    directory = SUPPORT / "Blender/5.0/scripts/addons"
    if directory.resolve() != HOME.resolve() / directory.relative_to(HOME) or not directory.is_dir():
        return
    for name in ("addon.py", "blender_mcp.py"):
        path = directory / name
        if path.is_symlink() or not path.is_file():
            continue
        try:
            source = path.read_bytes()
            nodes = ast.parse(source).body
            metadata = next(
                ast.literal_eval(n.value)
                for n in nodes
                if isinstance(n, ast.Assign)
                and any(isinstance(t, ast.Name) and t.id == "bl_info" for t in n.targets)
            )
        except (SyntaxError, ValueError, StopIteration):
            continue
        if not isinstance(metadata, dict) or metadata.get("name") not in {
            "Blender MCP",
            "MCP for Blender",
        }:
            continue
        author = metadata.get("author")
        credited = author == "Siddharth Ahuja" or (
            author == "BlenderMCP"
            and source.startswith(b"# Code created by Siddharth Ahuja: www.github.com/ahujasid ")
        )
        if credited and any(isinstance(n, ast.ClassDef) and n.name == "BlenderMCPServer" for n in nodes):
            path.unlink()
            print(f"Removed {path}")


def profiles():
    yield SUPPORT / "Claude/claude_desktop_config.json"
    yield HOME / ".claude.json"
    yield HOME / ".codex/config.toml"
    names = {"claude": ".claude.json", "codex": "config.toml"}
    for tool, folder in [("claude", "claude-profiles"), ("codex", "codex-accounts")]:
        yield from (SUPPORT / "orca" / folder).glob("*/home/" + names[tool])
    for tool, variable in [("claude", "CLAUDE_CONFIG_DIR"), ("codex", "CODEX_HOME")]:
        if root := os.environ.get(variable):
            yield Path(root) / names[tool]
    config = Path(os.environ.get("XDG_CONFIG_HOME", HOME / ".config"))
    routes = Path(os.environ.get("AGENT_ACCOUNTS_FILE", config / "agent-accounts/config"))
    if routes.is_file():
        for line in routes.read_text().splitlines():
            fields = line.strip().split(maxsplit=3)
            if len(fields) == 4 and fields[0] == "dir" and fields[2] in names:
                yield Path(fields[3]).expanduser() / names[fields[2]]


def legacy(entry):
    return (
        isinstance(entry, dict)
        and Path(entry.get("command", "")).name == "uvx"
        and entry.get("args") == ["blender-mcp"]
    )


def configure_entry(entry, binary, blender, claude_code):
    entry["command"] = str(binary)
    entry["args"] = []
    if claude_code:
        entry["type"] = "stdio"
    env = entry.setdefault("env", {})
    env.update(BLENDER_MCP_HOST=HOST, BLENDER_MCP_PORT=PORT, BLENDER_PATH=blender)


def update_client(profile, binary, blender, backup_dir):
    path = profile.resolve()
    original = path.read_bytes()
    codex = profile.suffix == ".toml"
    doc = tomlkit.parse(original.decode()) if codex else json.loads(original)
    before = deepcopy(doc.unwrap() if codex else doc)
    servers = doc.setdefault("mcp_servers" if codex else "mcpServers", {})
    entry = servers.setdefault("blender", {})
    if entry and not (legacy(entry) or entry.get("command") == str(binary)):
        raise ValueError(f"Another server owns 'blender' in {path}")
    claude_code = profile.name == ".claude.json"
    configure_entry(entry, binary, blender, claude_code)
    if claude_code:
        for project in doc.get("projects", {}).values():
            for local in project.get("mcpServers", {}).values():
                if legacy(local):
                    configure_entry(local, binary, blender, True)
    for name in list(servers):
        if name != "blender" and legacy(servers[name]):
            del servers[name]
    if before == doc:
        return
    rendered = tomlkit.dumps(doc) if codex else json.dumps(doc, ensure_ascii=False, indent=2) + "\n"
    with tempfile.NamedTemporaryFile(mode="w", dir=path.parent, delete=False) as out:
        tmp = Path(out.name)
        out.write(rendered)
    try:
        tmp.chmod(stat.S_IMODE(path.stat().st_mode))
        if path.read_bytes() != original:
            raise RuntimeError(f"{path} changed during provisioning; retry with the client closed")
        if backup_dir is not None:
            home = HOME.resolve()
            relative = (
                path.relative_to(home) if path.is_relative_to(home) else Path("nonhome", *path.parts[1:])
            )
            backup = backup_dir / relative
            backup.parent.mkdir(parents=True, exist_ok=True)
            with os.fdopen(os.open(backup, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
                out.write(original)
        if path.read_bytes() != original:
            raise RuntimeError(f"{path} changed during backup; retry with the client closed")
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)
    print(f"Updated {path}")


def official_server(binary):
    tool_dir = Path(subprocess.check_output(["uv", "tool", "dir"], text=True).strip()) / "blender-mcp"
    metadata = list(
        tool_dir.glob(f"lib/python*/site-packages/blender_mcp-{VERSION}.dist-info/direct_url.json")
    )
    source = json.loads(metadata[0].read_text()) if len(metadata) == 1 else {}
    return (
        binary.is_file()
        and (tool_dir / "bin/blender-mcp").is_file()
        and binary.samefile(tool_dir / "bin/blender-mcp")
        and source.get("url") == GIT
        and source.get("subdirectory") == "mcp"
        and source.get("vcs_info", {}).get("commit_id") == "2cea8d566dde07fbac28a61d698909d69724e853"
    )


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("action", choices=("setup", "cleanup", "codex"), default="setup", nargs="?")
    group = cli.add_mutually_exclusive_group()
    group.add_argument(
        "--backup-dir",
        type=Path,
        default=HOME / ".dotfiles-backup" / datetime.now().strftime("%Y%m%d-%H%M%S-%f"),
    )
    group.add_argument("--no-backup", action="store_true")
    options = cli.parse_args()
    action = options.action
    if action == "cleanup":
        cleanup()
        return
    blender = shutil.which(os.environ.get("BLENDER_PATH", "blender"))
    if not blender:
        raise SystemExit("Set BLENDER_PATH to the Blender executable.")
    bindir = subprocess.check_output(["uv", "tool", "dir", "--bin"], text=True).strip()
    binary = Path(bindir).resolve() / "blender-mcp"
    if not official_server(binary):
        if action == "codex":
            raise SystemExit("Install the official server with just blender-mcp first.")
        subprocess.run(
            ["uv", "tool", "install", "--python", "3.14", f"git+{GIT}@v{VERSION}#subdirectory=mcp"],
            check=True,
        )
        if not official_server(binary):
            raise SystemExit("The installed server does not match Blender Lab v" + VERSION)
    if action == "setup":
        repos = subprocess.check_output([blender, "-c", "extension", "repo-list"], text=True)
        if "blender_lab:" not in repos.splitlines():
            subprocess.run(
                [
                    blender,
                    "-c",
                    "extension",
                    "repo-add",
                    "blender_lab",
                    "--name",
                    "Blender Lab",
                    "--url",
                    "https://lab.blender.org/",
                ],
                check=True,
            )
        subprocess.run(
            [
                blender,
                "-b",
                "--disable-autoexec",
                "--python-exit-code",
                "1",
                "--python",
                str(Path(__file__).with_name("blender-mcp-addon.py")),
                "--",
                VERSION,
                HOST,
                PORT,
            ],
            check=True,
        )
        paths = profiles()
    else:
        path = Path(os.environ.get("CODEX_HOME", HOME / ".codex")) / "config.toml"
        if not path.is_file():
            raise SystemExit("The selected Codex profile does not have a config.toml.")
        paths = [path]
    for path in sorted({p for p in paths if p.is_file()}):
        update_client(path, binary, blender, None if options.no_backup else options.backup_dir)
    if action == "setup":
        cleanup()


if __name__ == "__main__":
    main()
