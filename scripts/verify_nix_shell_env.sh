#!/bin/sh
# A built system must not change the environment that a new shell inherits.
# Orca puts a guarded `rm` first on PATH for its agents, and nix-darwin's shell
# files used to replace PATH and set EDITOR=nano.
#   sh scripts/verify_nix_shell_env.sh [./result]
#
# Each shell runs twice in a temporary HOME with this repository's config: once
# as it is, and once after the /etc files of the built system. Nothing is
# activated. Projects that pin Ruby, Node.js, or Python are checked at the end.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
SYSTEM="$(CDPATH='' cd -- "${1:-./result}" && pwd -P)"
if [ ! -e "$SYSTEM/darwin-version.json" ]; then
  echo "[skip] only a Mac has nix-darwin's shell files"
  exit 0
fi
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-shell-env.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT HUP INT TERM
TEST_HOME="$(cd "$TEST_ROOT" && pwd)/home"
GUARD="$TEST_ROOT/rm-guard"
FISH="$SYSTEM/sw/bin/fish"
NIX_BASH="$SYSTEM/sw/bin/bash"

mkdir -p "$TEST_HOME/.config" "$GUARD" "$TEST_ROOT/now" "$TEST_ROOT/built"
ln -s "$REPO_ROOT/.config/zsh" "$TEST_HOME/.config/zsh"
ln -s "$REPO_ROOT/.config/mise" "$TEST_HOME/.config/mise"
mkdir -p "$TEST_HOME/.config/pnpm"
echo "store-dir=$TEST_ROOT/other-store" > "$TEST_HOME/.config/pnpm/rc"
ln -s "$REPO_ROOT/.bash_profile" "$TEST_HOME/.bash_profile"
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

# A project that pins a version gets it in a new shell, and one without a pin
# gets the Nix version. mise is the real one from the built system.
# The pinned versions are small scripts in its data folder, so nothing is downloaded.
PROJECTS="$TEST_ROOT/projects"
MISE_DATA="$TEST_ROOT/mise"

# with_mise <command...>: a clean environment without a network
with_mise() {
  env -i HOME="$TEST_HOME" USER="$(id -un)" TERM=dumb TMPDIR="$TEST_ROOT" ZDOTDIR="$TEST_ROOT/built" \
    DOTFILES_NIX_BIN="$SYSTEM/sw/bin" MISE_DATA_DIR="$MISE_DATA" MISE_CACHE_DIR="$TEST_ROOT/mise-cache" \
    MISE_STATE_DIR="$TEST_ROOT/mise-state" HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 \
    PATH="$SYSTEM/sw/bin:$TEST_ROOT/inherited:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin" "$@" < /dev/null
}

check_bash_login() {
  shims="$MISE_DATA/shims"
  guard="$TEST_HOME/.config/mise/guard"
  for login_bash in /bin/bash "$NIX_BASH"; do
    if ! with_mise XDG_CONFIG_HOME="$TEST_ROOT/other-config" "$login_bash" -lc \
      'command -v ruby python3 node mise; printf "%s\n" "$XDG_CONFIG_HOME" "$PATH"' \
      > "$TEST_ROOT/login.out" 2> "$TEST_ROOT/login.err" || [ -s "$TEST_ROOT/login.err" ]; then
      echo "[fail] $login_bash: login startup or command lookup failed" >&2
      cat "$TEST_ROOT/login.err" >&2
      FAIL=1
      continue
    fi
    printf '%s\n' "$shims/ruby" "$shims/python3" "$shims/node" "$SYSTEM/sw/bin/mise" "$TEST_HOME/.config" > "$TEST_ROOT/login.expected"
    if ! sed -n '1,5p' "$TEST_ROOT/login.out" | diff "$TEST_ROOT/login.expected" -; then
      echo "[fail] $login_bash: login command resolution or XDG_CONFIG_HOME" >&2
      FAIL=1
      continue
    fi
    login_path="$(sed -n '6p' "$TEST_ROOT/login.out")"
    case "$login_path:" in
      "$shims:$guard:$SYSTEM/sw/bin:"*":$TEST_ROOT/inherited:"*) ;;
      *)
        echo "[fail] $login_bash: login PATH order or inherited entry: $login_path" >&2
        FAIL=1
        continue
        ;;
    esac
    echo "[ok] $login_bash: login PATH puts shims, guard, and Nix first and keeps inherited entries"
  done
}
installed() {
  bin="$MISE_DATA/installs/$1/$2/${4:-bin}"
  mkdir -p "$bin"
  printf '%s\n' '#!/bin/sh' "echo pinned-$1-$2" > "$bin/$3"
  chmod +x "$bin/$3"
}
pin() {
  mkdir -p "$PROJECTS/$1/sub"
  printf '%s\n' "$3" > "$PROJECTS/$1/$2"
}
# in_shell <zsh|fish|bash|inherited> <project> <command>: what a new shell in that
# project runs, or for `inherited` what the PATH of a running session does
in_shell() {
  case "$1" in
    zsh) set -- "$2" "$3" /bin/zsh -c ;;
    fish) set -- "$2" "$3" "$FISH" -c ;;
    bash) set -- "$2" "$3" "$NIX_BASH" -lc ;;
    inherited) set -- "$2" "$3" /usr/bin/env PATH="$INHERITED" /bin/sh -c ;;
  esac
  PROJECT="$1"
  COMMAND="$2"
  shift 2
  (cd "$PROJECTS/$PROJECT/sub" && with_mise "$@" "$COMMAND" 2>&1)
}
gets() {
  for shell in $SHELLS; do
    if actual="$(in_shell "$shell" "$1" "$2 --version")" && [ "$(printf '%s\n' "$actual" | tail -1)" = "$3" ]; then
      echo "[ok] $shell: $2 in a folder with $1: $3"
    else
      echo "[fail] $shell: $2 in a folder with $1: expected $3, got $actual" >&2
      FAIL=1
    fi
  done
}
# A version that mise cannot provide must fail, not run another one. The shim or
# the guard says why, whichever comes to the end first.
refuses() {
  for shell in $SHELLS; do
    if actual="$(in_shell "$shell" "$1" "$2 --version")"; then
      echo "[fail] $shell: $2 in a folder with $1 ran another version: $actual" >&2
      FAIL=1
    elif printf '%s\n' "$actual" | grep -q "$3"; then
      echo "[ok] $shell: $2 in a folder with $1 stops with a message"
    else
      echo "[fail] $shell: $2 in a folder with $1 stops without saying why: $actual" >&2
      FAIL=1
    fi
  done
}

SHELLS="zsh fish bash"
installed node 24.11.1 node
installed node 24.11.1 npm
installed python 3.12.1 python3
installed ruby 3.3.1 ruby
installed pnpm 11.11.0 pnpm .
installed bun 1.4.0 bun
installed yarn 4.0.0 yarn .
pin packageManager package.json '{"packageManager":"pnpm@11.11.0"}'
pin devEngines package.json '{"devEngines":{"packageManager":{"name":"yarn","version":"4.0.0"}}}'
pin bun .tool-versions 'bun 1.4.0'
pin .node-version .node-version 24.11.1
pin .nvmrc .nvmrc v24.11.1
pin .python-version .python-version 3.12
pin .ruby-version .ruby-version 3.3.1
pin .tool-versions .tool-versions 'ruby 3.3.1'
pin 'no pin' .editorconfig ''
pin 'a missing version' .ruby-version 3.1
pin 'a missing Node.js' .node-version 23.1.0
pin 'a missing Python' .python-version 3.11.1

all_pins() {
  gets .node-version node pinned-node-24.11.1
  gets .node-version npm pinned-node-24.11.1
  gets .nvmrc node pinned-node-24.11.1
  gets .python-version python3 pinned-python-3.12.1
  gets .ruby-version ruby pinned-ruby-3.3.1
  gets .tool-versions ruby pinned-ruby-3.3.1
  gets packageManager pnpm pinned-pnpm-11.11.0
  gets devEngines yarn pinned-yarn-4.0.0
  gets bun bun pinned-bun-1.4.0
  for tool in node npm python3 ruby pnpm bun; do
    gets 'no pin' "$tool" "$("$SYSTEM/sw/bin/$tool" --version)"
  done
  refuses 'a missing version' ruby 'pins ruby 3.1'
  refuses 'a missing Node.js' node 'pins node 23.1.0\|install core:node@23.1.0'
  refuses 'a missing Node.js' npm 'pins node 23.1.0\|install core:node@23.1.0'
  refuses 'a missing Python' python3 'pins python 3.11.1\|install core:python@3.11.1'
}
echo "-- mise has no shims yet, as on a new Mac"
for shell in $SHELLS; do
  exports="$(in_shell "$shell" 'no pin' 'env')"
  for setting in PNPM_CONFIG_PM_ON_FAIL=ignore PNPM_CONFIG_RUNTIME_ON_FAIL=ignore \
    "PNPM_CONFIG_STORE_DIR=$TEST_HOME/.local/share/pnpm/store" npm_config_manage_package_manager_versions=false; do
    if ! printf '%s\n' "$exports" | grep -Fxq "$setting"; then
      echo "[fail] $shell: expected $setting in the environment" >&2
      FAIL=1
    fi
  done
  store="$(in_shell "$shell" 'no pin' 'pnpm store path')"
  case "$store" in
    "$TEST_HOME"/.local/share/pnpm/store/v*) ;;
    *)
      echo "[fail] $shell: unexpected pnpm store: $store" >&2
      FAIL=1
      ;;
  esac
done
all_pins
echo "-- mise has its shims"
(cd "$PROJECTS" && with_mise "$SYSTEM/sw/bin/mise" reshim)
[ -e "$MISE_DATA/shims/node" ] || {
  echo "[fail] mise made no shim for node" >&2
  FAIL=1
}
check_bash_login
all_pins

# Orca's sessions have ~/.local/bin first, where mise's own installer leaves a
# second mise. The shims belong to the one from Nix, so only that one may run.
SECOND="$TEST_HOME/.local/bin"
mkdir -p "$SECOND"
# A shim runs mise under the name of the command, so the name is passed on.
printf '%s\n' '#!/bin/bash' "echo \"\$*\" >> '$TEST_ROOT/second-mise'" \
  "exec -a \"\$0\" '$SYSTEM/sw/bin/mise' \"\$@\"" > "$SECOND/mise"
chmod +x "$SECOND/mise"
ln -s "$MISE_DATA/shims" "$TEST_ROOT/other-shims"
# A shim that sits outside mise's own folder.
mkdir "$TEST_ROOT/stray"
for tool in node npm ruby; do ln -s "$SECOND/mise" "$TEST_ROOT/stray/$tool"; done
MISE_GUARD="$TEST_HOME/.config/mise/guard"
SHELLS=inherited
for shims in "$MISE_DATA/shims" "$TEST_ROOT/other-shims/"; do
  echo "-- another mise is first on PATH, shims in ${shims#"$TEST_ROOT/"}"
  INHERITED="$SECOND:$shims:$MISE_GUARD:$TEST_ROOT/stray:$SYSTEM/sw/bin:/usr/bin:/bin"
  all_pins
done
if [ -e "$TEST_ROOT/second-mise" ]; then
  echo "[fail] the guard ran the other mise: $(sort -u "$TEST_ROOT/second-mise" | tr '\n' ';')" >&2
  FAIL=1
fi

# An install in such a session links every shim to that other mise.
(cd "$PROJECTS" && with_mise /usr/bin/env PATH="$SECOND:$SYSTEM/sw/bin:/usr/bin:/bin" mise reshim --force)
[ "$MISE_DATA/shims/node" -ef "$SECOND/mise" ] || {
  echo "[fail] the shims link to $(readlink "$MISE_DATA/shims/node"), not to the other mise" >&2
  FAIL=1
}
SHELLS="zsh fish bash inherited"
echo "-- the shims link to another mise"
all_pins

exit "$FAIL"
