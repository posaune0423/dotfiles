#!/bin/sh
# Karabiner starts its user agents during installation. Give it the configured
# directory before Homebrew runs, so it cannot create a competing directory.
set -eu

config="$1"
source="$2"
link="$config/karabiner"
if [ -e "$link" ] || [ -L "$link" ]; then exit 0; fi

if [ -L "$config" ] || { [ -e "$config" ] && [ ! -d "$config" ]; }; then
  echo "[fail] cannot prepare the Karabiner link under $config; kept it as-is" >&2
  exit 1
fi
if [ ! -f "$source/karabiner.json" ]; then
  echo "[fail] the Karabiner settings are missing at $source/karabiner.json" >&2
  exit 1
fi
mkdir -p "$config"
"$3" -sT "$source" "$link"
