"""Run on macOS with uv and Blender installed. Use only temporary client and Blender data."""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import tomllib
from pathlib import Path


def write(path, content):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content)


if sys.platform != "darwin":
    raise SystemExit("This integration check needs macOS sandbox-exec and Blender.")
with tempfile.TemporaryDirectory() as tmp:
    home = Path(tmp).resolve()
    root = home / "fixture"
    root.mkdir()
    # macOS Blender can ignore HOME and use the real Library directory. Deny every
    # filesystem write outside the fixture, including from uv and Blender children.
    fence = [
        "/usr/bin/sandbox-exec",
        "-D",
        f"ROOT={root}",
        "-p",
        (
            "(version 1)(allow default)(deny file-write*)"
            '(allow file-write* (subpath (param "ROOT")) (literal "/dev/null"))'
        ),
    ]
    denied = home / "outside"
    subprocess.run(
        fence
        + [
            sys.executable,
            "-c",
            (
                "import errno, sys\ntry: open(sys.argv[1], 'w')\n"
                "except PermissionError as e: assert e.errno == errno.EPERM\n"
                "else: sys.exit('missing filesystem protection')"
            ),
            str(denied),
        ],
        check=True,
    )
    home = root
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("CLAUDE_", "CODEX_", "ORCA_", "BLENDER_", "UV_", "XDG_", "AGENT_ACCOUNT"))
    }
    resources = home / "blender"
    env.update(
        HOME=str(home),
        TMPDIR=str(home),
        BLENDER_USER_RESOURCES=str(resources),
        UV_CACHE_DIR=str(home / "cache"),
        UV_TOOL_DIR=str(home / "tools"),
        UV_TOOL_BIN_DIR=str(home / "bin"),
    )
    for key in ("CONFIG", "EXTENSIONS", "SCRIPTS"):
        folder = resources / key.lower()
        folder.mkdir(parents=True)
        env["BLENDER_USER_" + key] = str(folder)
    # Resolve mise shims before switching home and enforcing the write boundary.
    for name in ("uv", "just"):
        tool = Path(shutil.which(name))
        if tool.parent.name == "shims":
            tool = Path(subprocess.check_output(["mise", "which", name], text=True).strip())
        env["PATH"] = str(tool.parent) + os.pathsep + env["PATH"]
    verify_paths = (
        "import bpy,os,pathlib; "
        "assert all(pathlib.Path(bpy.utils.user_resource(k)).resolve() == pathlib.Path(os.environ['BLENDER_USER_'+k]) "
        "for k in ('CONFIG','EXTENSIONS','SCRIPTS')); "
    )
    subprocess.run(
        fence
        + [
            "blender",
            "-b",
            "--factory-startup",
            "--python-exit-code",
            "1",
            "--python-expr",
            verify_paths
            + "bpy.context.preferences.system.use_online_access=True; bpy.ops.wm.save_userpref()",
        ],
        env=env,
        check=True,
    )
    assert (resources / "config/userpref.blend").is_file()
    desktop = home / "Library/Application Support/Claude/claude_desktop_config.json"
    claude = home / ".claude.json"
    codex = home / ".codex/config.toml"
    routed = home / "account with spaces/config.toml"
    write(home / ".config/agent-accounts/config", f"dir example codex {routed.parent}\n")
    old = {"command": "uvx", "args": ["blender-mcp"]}
    for path in [desktop, claude]:
        write(
            path, json.dumps({"keep": True, "mcpServers": {"legacy": old, "other": {"command": "keep"}}})
        )
    claude_data = json.loads(claude.read_bytes())
    claude_data["projects"] = {
        "with-old": {"mcpServers": {"blender": old}, "keep": True},
        "with-custom": {"mcpServers": {"blender": {"command": "different"}}},
    }
    write(claude, json.dumps(claude_data))
    for path in [codex, routed]:
        write(
            path,
            '# keep this comment\n[mcp_servers.blender]\ncommand = "uvx"\nargs = ["blender-mcp"]\nstartup_timeout_sec = 120\n',
        )
    addons = home / "Library/Application Support/Blender/5.0/scripts/addons"
    write(
        addons / "addon.py",
        '# Code created by Siddharth Ahuja: www.github.com/ahujasid © 2025\nbl_info = {"author":"BlenderMCP","name":"Blender MCP","version":(1,2)}\nclass BlenderMCPServer: pass\n',
    )
    write(addons / "blender_mcp.py", "# unrelated add-on\n")
    originals = {p.relative_to(home): p.read_bytes() for p in (desktop, claude, codex, routed)}
    subprocess.run(fence + ["just", "blender-mcp"], env=env, check=True)
    (backup_dir,) = (home / ".dotfiles-backup").iterdir()
    assert all((backup_dir / p).read_bytes() == content for p, content in originals.items())
    local = json.loads(claude.read_bytes())["projects"]
    assert local["with-old"]["mcpServers"]["blender"]["command"] == str(home / "bin/blender-mcp")
    assert local["with-old"]["keep"] and local["with-custom"] == claude_data["projects"]["with-custom"]
    for path in [desktop, claude, codex, routed]:
        data = (
            tomllib.loads(path.read_text()) if path.suffix == ".toml" else json.loads(path.read_text())
        )
        if path.suffix == ".toml":
            entry = data["mcp_servers"]["blender"]
            assert entry["startup_timeout_sec"] == 120 and "# keep this comment" in path.read_text()
        else:
            assert data["keep"] and data["mcpServers"]["other"] == {"command": "keep"}
            assert "legacy" not in data["mcpServers"]
            entry = data["mcpServers"]["blender"]
        assert entry["command"] == str(home / "bin/blender-mcp") and not entry["args"]
        assert (
            entry["env"]["BLENDER_MCP_HOST"] == "127.0.0.1"
            and entry["env"]["BLENDER_MCP_PORT"] == "9876"
        )
    assert (
        not (addons / "addon.py").exists()
        and (addons / "blender_mcp.py").read_text() == "# unrelated add-on\n"
    )
    assert not (home / "Library/Application Support/orca").exists()
    (prefs,) = (home / "blender").rglob("userpref.blend")
    files = [desktop, claude, codex, routed, prefs, home / "bin/blender-mcp"]
    subprocess.run(
        fence
        + [
            "blender",
            "-b",
            "--python-exit-code",
            "1",
            "--python-expr",
            verify_paths + 'a=bpy.context.preferences.addons["bl_ext.blender_lab.mcp"].preferences; '
            'assert (a.host,a.port,a.use_autostart)==("127.0.0.1",9876,True)',
        ],
        env=env,
        check=True,
    )
    before = [(p.read_bytes(), p.stat().st_mtime_ns) for p in files]
    subprocess.run(fence + ["just", "blender-mcp"], env=env, check=True)
    assert before == [(p.read_bytes(), p.stat().st_mtime_ns) for p in files]
    assert list((home / ".dotfiles-backup").iterdir()) == [backup_dir]
    print("OK: client entries, migration, user preferences and repeat provision")
