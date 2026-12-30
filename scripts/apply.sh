#!/bin/sh
# Make ./result the running environment, if scripts/build.sh tested it.
# Called by `nix run .#apply`. Asks for the sudo password,
# but not for a home folder on Linux, which belongs to the user.
#   sh scripts/apply.sh [<command that must succeed first>...]
# The command also gets `--before-apply <the build>`.
set -eu

cd "$(dirname -- "$0")/.."
build_dir="${DOTFILES_BUILD_DIR:-.}"
result="$build_dir/result"
checked="$build_dir/result-checked"
if [ ! -x "$result/activate" ]; then
  echo "[fail] there is no build; run the build command first" >&2
  exit 1
fi
build="$(readlink -f "$result")"
if [ ! -e "$checked" ] || [ "$(readlink -f "$checked")" != "$build" ]; then
  echo "[fail] the last build did not pass its checks; run the build command again" >&2
  exit 1
fi
[ "$#" -eq 0 ] || "$@" --before-apply "$build"
if [ -e "$build/home-path" ]; then
  exec "$build/activate"
fi
if [ -x "$build/bin/switch-to-configuration" ]; then
  sudo nix-env -p /nix/var/nix/profiles/system --set "$build"
  exec sudo "$build/bin/switch-to-configuration" switch
fi

sh scripts/agent-clis.sh --check
if [ ! -x "$build/activation-coordinator" ]; then
  echo "[fail] rebuild with the generation coordinator before applying" >&2
  exit 1
fi
exec sudo "$build/activation-coordinator" apply "$build"
