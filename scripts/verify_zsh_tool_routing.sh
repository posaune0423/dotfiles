#!/bin/sh
# A login zsh must resolve a tool from the mise shims first (a work repository
# may pin it), then from Nix, then from ~/.local/bin and the system.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-zsh-path.XXXXXX")"
TEST_HOME="$TEST_ROOT/home"
TEST_ZDOTDIR="$TEST_ROOT/zdotdir"
MISE_SHIMS="$TEST_HOME/.local/share/mise/shims"
NIX_BIN="$TEST_ROOT/nix-bin"
trap 'rm -rf "$TEST_ROOT"' EXIT HUP INT TERM

mkdir -p "$TEST_HOME/.config" "$TEST_HOME/.local/bin" "$MISE_SHIMS" "$NIX_BIN" "$TEST_ZDOTDIR"
ln -s "$REPO_ROOT/.config/zsh" "$TEST_HOME/.config/zsh"
ln -s "$REPO_ROOT/.zshenv" "$TEST_ZDOTDIR/.zshenv"
ln -s "$REPO_ROOT/.zprofile" "$TEST_ZDOTDIR/.zprofile"
for tool in "$MISE_SHIMS/node" "$NIX_BIN/node" "$NIX_BIN/python3" "$NIX_BIN/launchctl" "$TEST_HOME/.local/bin/example"; do
  printf '%s\n' '#!/bin/sh' 'exit 0' > "$tool"
  chmod +x "$tool"
done

FAIL=0
expect() {
  actual="$({
    HOME="$TEST_HOME" ZDOTDIR="$TEST_ZDOTDIR" DOTFILES_NIX_BIN="$NIX_BIN" \
      PATH="/usr/local/bin:/usr/bin:/bin:$MISE_SHIMS" \
      /bin/zsh -l -c "command -v $1"
  } 2> /dev/null)"
  if [ "$actual" != "$2" ]; then
    echo "[fail] $1: expected $2, got $actual" >&2
    FAIL=1
  else
    echo "[ok] $1: $3"
  fi
}

expect node "$MISE_SHIMS/node" "mise shim ahead of Nix"
expect python3 "$NIX_BIN/python3" "Nix ahead of the system"
expect example "$TEST_HOME/.local/bin/example" "user tools are reachable"

exit "$FAIL"
