#!/bin/sh
# Open one app in the background, unless it is missing or already running.
# Usage: open-login-app.sh <app name> [folder...]
# Started at login by nix/modules/home/darwin/login-apps.nix.
set -eu

name="${1:?usage: open-login-app.sh <app name> [folder...]}"
shift
# The copy that Nix manages wins over an older one in /Applications.
[ "$#" -gt 0 ] || set -- "/Applications/Nix Apps" /Applications "$HOME/Applications"

app=
for folder in "$@"; do
  if [ -d "$folder/$name.app" ]; then
    app="$folder/$name.app"
    break
  fi
done
if [ -z "$app" ]; then
  echo "[skip] $name is not installed"
  exit 0
fi

# Ask by bundle ID, so a running copy from another folder counts too.
id="$(plutil -extract CFBundleIdentifier raw -expect string -o - "$app/Contents/Info.plist")"
if [ -z "$id" ]; then
  echo "[error] $name has no bundle ID" >&2
  exit 1
fi
running="$(lsappinfo find "bundleid=$id")"
if [ -n "$running" ]; then
  echo "[skip] $name is already running"
  exit 0
fi

# Ask LaunchServices for this bundle by path and leave the front app in place.
open -g -a "$app"
echo "[ok] opened $app"
