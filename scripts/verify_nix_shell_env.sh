#!/bin/sh
# A built system must not change the environment that a new shell inherits.
# Orca puts a guarded `rm` first on PATH for its agents, and nix-darwin's shell
# files used to replace PATH and set EDITOR=nano.
#   sh scripts/verify_nix_shell_env.sh [./result]
#
# Each shell runs twice in a temporary HOME with this repository's config: once
# as it is, and once after the /etc files of the built system. Nothing is
# activated.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
SYSTEM="$(CDPATH='' cd -- "${1:-./result}" && pwd -P)"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-shell-env.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT HUP INT TERM
TEST_HOME="$TEST_ROOT/home"
GUARD="$TEST_ROOT/rm-guard"
FISH="$SYSTEM/sw/bin/fish"

mkdir -p "$TEST_HOME/.config" "$GUARD" "$TEST_ROOT/now" "$TEST_ROOT/built"
ln -s "$REPO_ROOT/.config/zsh" "$TEST_HOME/.config/zsh"
# fish writes its variables next to its config, so it gets a copy.
cp -R "$REPO_ROOT/.config/fish" "$TEST_HOME/.config/fish"
rm -f "$TEST_HOME/.config/fish/fish_variables"
printf '%s\n' '#!/bin/sh' 'exit 0' > "$GUARD/rm"
chmod +x "$GUARD/rm"

# Files under /etc that each shell reads before the user's own.
etc() {
  for file in "$@"; do
    if [ -e "$SYSTEM/etc/$file" ]; then
      printf '. "%s"\n' "$SYSTEM/etc/$file"
    fi
  done
}
user_zsh() {
  printf '. "%s"\n' "$REPO_ROOT/.zshenv"
}
user_zsh > "$TEST_ROOT/now/.zshenv"
{
  etc zshenv
  user_zsh
} > "$TEST_ROOT/built/.zshenv"
: > "$TEST_ROOT/now/bashrc"
etc bashrc > "$TEST_ROOT/built/bashrc"
: > "$TEST_ROOT/now/config.fish"
etc fish/config.fish > "$TEST_ROOT/built/config.fish"

# shellcheck disable=SC2016 # the tested shell expands these
REPORT='command -v rm; echo "$EDITOR"; echo "$PAGER"; echo "$PATH"'

# run <now|built> <zsh|bash|fish>: rm, EDITOR, PAGER, PATH, one per line
run() {
  case "$2" in
    zsh) set -- "$1" /bin/zsh -c "$REPORT" ;;
    bash) set -- "$1" /bin/bash --rcfile "$TEST_ROOT/$1/bashrc" -i -c "$REPORT" ;;
    fish) set -- "$1" "$FISH" -C "source $TEST_ROOT/$1/config.fish" -c \
      'command -v rm; echo $EDITOR; echo $PAGER; string join : $PATH' ;;
  esac
  STAGE="$1"
  shift
  env -i HOME="$TEST_HOME" USER="$(id -un)" TERM=dumb TMPDIR="$TEST_ROOT" ZDOTDIR="$TEST_ROOT/$STAGE" \
    EDITOR=nvim PAGER=less PATH="$GUARD:$TEST_ROOT/inherited:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
    "$@" 2> /dev/null < /dev/null
}

FAIL=0
for shell in zsh bash fish; do
  run now "$shell" > "$TEST_ROOT/now/$shell" || true
  run built "$shell" > "$TEST_ROOT/built/$shell" || true
  for stage in now built; do
    out="$TEST_ROOT/$stage/$shell"
    printf '%-4s %-5s rm=%s EDITOR=%s PAGER=%s PATH=%s entries\n' "$shell" "$stage" \
      "$(sed -n 1p "$out" | sed "s#$TEST_ROOT/##")" "$(sed -n 2p "$out")" "$(sed -n 3p "$out")" \
      "$(sed -n 4p "$out" | tr ':' '\n' | grep -c .)"
  done
  if [ "$(sed -n 1p "$TEST_ROOT/built/$shell")" != "$GUARD/rm" ]; then
    echo "[fail] $shell: rm is no longer the guarded one" >&2
    FAIL=1
  elif ! cmp -s "$TEST_ROOT/now/$shell" "$TEST_ROOT/built/$shell"; then
    echo "[fail] $shell: the built system changes the environment:" >&2
    diff "$TEST_ROOT/now/$shell" "$TEST_ROOT/built/$shell" >&2 || true
    FAIL=1
  else
    echo "[ok] $shell: PATH, rm, EDITOR, and PAGER stay as inherited"
  fi
done

exit "$FAIL"
