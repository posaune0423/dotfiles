#!/bin/sh
# Prepare vendor-managed installs as the login user, before switching Nix generations.
set -eu

case "${1:-}" in
  --check | --install | --install-verified) mode="$1" ;;
  *)
    echo "usage: sh scripts/agent-clis.sh --check|--install|--install-verified" >&2; exit 2
    ;;
esac
if [ "$#" -ne 1 ] || [ "$(id -u)" -eq 0 ]; then
  echo "[fail] run as the user who will use Claude Code and Codex, without sudo" >&2
  exit 1
fi

home="$(cd "$HOME" && pwd -P)"
bin="$home/.local/bin"

# Initial Mac bootstrap only. The Claude digest is from Anthropic's signed
# manifest. The Codex script is the official installer at release rust-v0.180.0.
CLAUDE_BOOTSTRAP_VERSION=2.1.358
CLAUDE_BOOTSTRAP_SHA256=82c0947e258f28cc8531d6d37fb367f06f2731c9bc06368a54038250c34b8d89
CODEX_BOOTSTRAP_COMMIT=cc8ab2ea5654c15673ca3095fee461c88429a0c3
CODEX_BOOTSTRAP_SHA256=a1b306ce2341477eb7d1394055936020e2e1e2889ef02381b2265b57b37b991d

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
  if [ "$mode" = --install-verified ]; then
    case "$1" in
      claude)
        url="https://downloads.claude.ai/claude-code-releases/$CLAUDE_BOOTSTRAP_VERSION/darwin-arm64/claude"
        expected_sha="$CLAUDE_BOOTSTRAP_SHA256"
        ;;
      codex)
        url="https://raw.githubusercontent.com/openai/codex/$CODEX_BOOTSTRAP_COMMIT/scripts/install/install.sh"
        expected_sha="$CODEX_BOOTSTRAP_SHA256"
        ;;
    esac
    curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --connect-timeout 10 --max-time 600 "$url" -o "$installer"
    actual_sha="$(shasum -a 256 "$installer")"
    if [ "${actual_sha%% *}" != "$expected_sha" ]; then
      echo "[fail] unverified $1 installer: SHA-256 mismatch" >&2
      exit 1
    fi
  else
    /usr/bin/curl --fail --silent --show-error --location --connect-timeout 10 --max-time 60 "$url" -o "$installer"
  fi
  if [ "$mode" = --install-verified ] && [ "$1" = claude ]; then
    chmod u+x "$installer"
    set -- "$installer" install "$CLAUDE_BOOTSTRAP_VERSION"
  else
    set -- "$interpreter" "$installer"
  fi
  env -i HOME="$home" TMPDIR="${TMPDIR:-/tmp}" SHELL="$interpreter" \
    PATH="$bin:/usr/bin:/bin:/usr/sbin:/sbin" CODEX_NON_INTERACTIVE=1 \
    "$@" < /dev/null
  rm -f "$installer"
  trap - EXIT HUP INT TERM
}

for tool in claude codex; do
  if [ "$mode" != --check ] && [ ! -e "$bin/$tool" ] && [ ! -L "$bin/$tool" ]; then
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
