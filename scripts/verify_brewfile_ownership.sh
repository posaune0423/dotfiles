#!/bin/sh
# Exercise the Brewfile ownership check without reading or changing installed formulas.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-brewfile-test.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM

BREWFILE="$WORK_DIR/Brewfile"
BREW_LOCKFILE="$WORK_DIR/Brewfile.lock"
NIX_TOOLS="$REPO_ROOT/nix/tools.nix"
ZSHENV="$WORK_DIR/zshenv"
export BREWFILE BREW_LOCKFILE NIX_TOOLS ZSHENV

: > "$BREW_LOCKFILE"
printf '%s\n' 'export HOMEBREW_FORBIDDEN_FORMULAE="openjdk"' > "$ZSHENV"
printf '%s\n' 'brew "example-unmanaged"' > "$BREWFILE"
sh "$REPO_ROOT/scripts/verify_brewfile.sh"

printf '%s\n' 'brew "ffmpeg"' >> "$BREWFILE"
status=0
sh "$REPO_ROOT/scripts/verify_brewfile.sh" > "$WORK_DIR/out" 2>&1 || status=$?
if [ "$status" -ne 1 ] ||
  ! grep -Fq 'managed by both Homebrew and Nix' "$WORK_DIR/out" ||
  ! grep -Fxq '  ffmpeg-patched' "$WORK_DIR/out"; then
  printf '[fail] expected Homebrew ffmpeg to overlap with Nix ffmpeg-patched, got exit %s\n' "$status" >&2
  cat "$WORK_DIR/out" >&2
  exit 1
fi

echo '[ok] Homebrew ffmpeg overlaps with Nix ffmpeg-patched'
