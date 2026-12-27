#!/bin/sh
# Make ./result the running environment, if scripts/build.sh tested it.
# Called by `nix run .#apply`. Asks for the sudo password.
#   sh scripts/apply.sh [<command that must succeed first>...]
# The command also gets `--before-apply <the build>`.
set -eu

cd "$(dirname -- "$0")/.."
if [ ! -x ./result/activate ]; then
  echo "[fail] there is no build; run the build command first" >&2
  exit 1
fi
build="$(readlink -f ./result)"
if [ ! -e ./result-checked ] || [ "$(readlink -f ./result-checked)" != "$build" ]; then
  echo "[fail] the last build did not pass its checks; run the build command again" >&2
  exit 1
fi
[ "$#" -eq 0 ] || "$@" --before-apply "$build"
sh scripts/agent-clis.sh --check
sudo nix-env -p /nix/var/nix/profiles/system --set "$build"
sudo "$build/activate"
