#!/bin/sh
# install.sh and nix/home/links.nix must link the same files, so that leaving
# Nix (docs/nix-migration.md) restores every link.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-links.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM

sed -nE 's/^ *link_item "\$DOTFILES_DIR\/([^"]+)".*/\1/p' "$REPO_ROOT/install.sh" | sort -u > "$WORK_DIR/installer"
{
  # `"target" = "source";` pairs, then the names under `.config/${name}`.
  sed -nE 's/^    "[^"]+" = "([^"]+)";/\1/p' "$REPO_ROOT/nix/home/links.nix"
  sed -nE '/lib.genAttrs/,/\]\)/s/^    "([^"]+)"$/.config\/\1/p' "$REPO_ROOT/nix/home/links.nix"
} | sort -u > "$WORK_DIR/nix"

if [ ! -s "$WORK_DIR/nix" ] || ! diff -u "$WORK_DIR/installer" "$WORK_DIR/nix"; then
  echo "[fail] install.sh (-) and nix/home/links.nix (+) link different files" >&2
  exit 1
fi
echo "[ok] install.sh and nix/home/links.nix link the same files"
