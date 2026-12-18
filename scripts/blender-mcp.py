# /// script
# requires-python = ">=3.11"
# dependencies = ["tomlkit==0.13.3"]
# ///
"""Provision Blender Lab MCP and merge its entry into installed clients."""

import argparse
import os
import sys
from datetime import datetime
from pathlib import Path

# Keep the public CLI and pass the interpreter containing the pinned format codec.
if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("action", choices=("setup", "cleanup", "codex"), default="setup", nargs="?")
    group = cli.add_mutually_exclusive_group()
    group.add_argument(
        "--backup-dir",
        type=Path,
        default=Path.home() / ".dotfiles-backup" / datetime.now().strftime("%Y%m%d-%H%M%S-%f"),
    )
    group.add_argument("--no-backup", action="store_true")
    options = cli.parse_args()
    args = [] if options.no_backup else [str(options.backup_dir)]
    os.environ.setdefault("BUN_RUNTIME_TRANSPILER_CACHE_PATH", "0")
    os.execlp(
        "bun", "bun", "--no-env-file", str(Path(__file__).with_suffix(".ts")), sys.executable, options.action, *args
    )
