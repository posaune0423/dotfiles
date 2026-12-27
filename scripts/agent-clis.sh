#!/bin/sh
# Prepare vendor-managed installs as the login user, before switching Nix generations.
set -eu

case "${1:-}" in
  --check | --install) mode="$1" ;;
  *)
    echo "usage: sh scripts/agent-clis.sh --check|--install" >&2; exit 2
    ;;
esac
if [ "$#" -ne 1 ] || [ "$(id -u)" -eq 0 ]; then
  echo "[fail] run as the user who will use Claude Code and Codex, without sudo" >&2
  exit 1
fi

home="$(cd "$HOME" && pwd -P)"
bin="$home/.local/bin"

check_tool() {
  tool="$1"
  case "$tool" in
    claude) expected="$home/.local/share/claude/versions" ;;
    codex) expected="$home/.codex/packages/standalone/releases" ;;
  esac
  expected="$(readlink -f "$expected" 2> /dev/null)" || return 1
  target="$(readlink -f "$bin/$tool" 2> /dev/null)" || return 1
  case "$target" in
    "$expected"/*) [ -x "$target" ] && "$bin/$tool" --version < /dev/null ;;
    *) return 1 ;;
  esac
}

install_tool() {
  case "$1" in
    claude)
      url=https://claude.ai/install.sh
      interpreter=/bin/bash
      ;;
    codex)
      url=https://chatgpt.com/codex/install.sh
      interpreter=/bin/sh
      ;;
  esac
  # Putting the destination on PATH avoids installer edits to shell profiles.
  # Do not pass an Orca account's CODEX_HOME or CLAUDE_CONFIG_DIR to the installers.
  installer="$(mktemp "${TMPDIR:-/tmp}/dotfiles-agent-cli.XXXXXX")"
  trap 'rm -f "$installer"' EXIT
  trap 'exit 1' HUP INT TERM
  /usr/bin/curl --fail --silent --show-error --location --connect-timeout 10 --max-time 60 "$url" -o "$installer"
  env -i HOME="$home" TMPDIR="${TMPDIR:-/tmp}" SHELL="$interpreter" \
    PATH="$bin:/usr/bin:/bin:/usr/sbin:/sbin" CODEX_NON_INTERACTIVE=1 \
    "$interpreter" "$installer" < /dev/null
  rm -f "$installer"
  trap - EXIT HUP INT TERM
}

for tool in claude codex; do
  if [ "$mode" = --install ] && [ ! -e "$bin/$tool" ] && [ ! -L "$bin/$tool" ]; then
    install_tool "$tool"
  fi
  if ! check_tool "$tool"; then
    echo "[fail] $bin/$tool is not a working vendor install. See docs/nix-migration.md, step 4." >&2
    exit 1
  fi
done

if [ "$mode" = --check ]; then
  for tool in claude codex; do
    shim="${MISE_DATA_DIR:-$home/.local/share/mise}/shims/$tool"
    if [ -e "$shim" ] || [ -L "$shim" ]; then
      echo "[fail] $shim can shadow $tool. See docs/nix-migration.md, step 4." >&2
      exit 1
    fi
  done
fi
