#!/bin/sh
# Make ./result the running environment, if scripts/build.sh tested it.
# Called by `nix run .#apply`. Asks for the sudo password.
set -eu

# `just apply` hands its arguments on to here. None has a meaning yet.
if [ "$#" -gt 0 ]; then
  echo "[fail] unknown option: $1" >&2
  exit 2
fi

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
sh scripts/agent-clis.sh --check
sudo nix-env -p /nix/var/nix/profiles/system --set "$build"
sudo "$build/activate"
