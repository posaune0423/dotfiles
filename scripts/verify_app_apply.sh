#!/bin/sh
# Install, update, and roll back a real app with the built `dotfiles-apps`, in a
# throwaway HOME. Nothing outside that folder and the Nix store changes.
#   sh scripts/verify_app_apply.sh [<dotfiles-apps binary>]
set -eu
cd "$(dirname "$0")/.."
WORK_DIR="$(cd "$(mktemp -d "${TMPDIR:-/tmp}/app-apply.XXXXXX")" && pwd -P)"
trap 'chmod -R u+w "$WORK_DIR"; rm -rf "$WORK_DIR"' EXIT HUP INT TERM
BIN="${1:-$(nix build --no-link --print-out-paths '.#dotfiles-apps')/bin/dotfiles-apps}"
APP="$WORK_DIR/home/Applications/Nix Apps/MonitorControl.app"

fail() {
  echo "[fail] $*" >&2
  exit 1
}
dotfiles_apps() {
  env -i HOME="$WORK_DIR/home" TMPDIR="$WORK_DIR" DOTFILES_APPS_CONFIG="$WORK_DIR/config.json" "$BIN" "$@"
}
# expect <version> <text in the output> <command...>
expect() {
  version="$1" text="$2"
  shift 2
  dotfiles_apps "$@" > "$WORK_DIR/out" 2>&1 || true
  cat "$WORK_DIR/out"
  grep -qF "$text" "$WORK_DIR/out" || fail "$*: no \"$text\""
  found="$(plutil -extract CFBundleShortVersionString raw -o - "$APP/Contents/Info.plist")"
  [ "$found" = "$version" ] || fail "$*: $found is installed, not $version"
  codesign --verify --deep --strict "$APP" || fail "$*: the signature is broken"
  # LaunchServices misses an upgrade when files keep the 1970 time of the store.
  old="$(find "$APP" ! -newer "$WORK_DIR/start" | head -n 3)"
  [ -z "$old" ] || fail "$*: old timestamps: $old"
  echo "[ok] $*: $version"
}
offer() { jq "$1" "$WORK_DIR/new.json" > "$WORK_DIR/offer.json"; }

mkdir "$WORK_DIR/home"
touch -t 200101020000 "$WORK_DIR/start"
jq '{ monitorcontrol }' nix/packages/apps.json > "$WORK_DIR/new.json"
NEW="$(jq -r .monitorcontrol.version "$WORK_DIR/new.json")"
# An older release of the same vendor, as the state of the last switch.
jq '.monitorcontrol += {
  version: "4.3.3",
  url: "https://github.com/MonitorControl/MonitorControl/releases/download/v4.3.3/MonitorControl.4.3.3.dmg",
  sha256: "9b2c7769da14dc5618aece8b1514a25edc12b286ae8e343f3d880017f5ee9368"
}' "$WORK_DIR/new.json" > "$WORK_DIR/old.json"
jq --arg url "file://$WORK_DIR/offer.json" '{ names: ["monitorcontrol"], trusted: ., lockUrl: $url }' \
  "$WORK_DIR/old.json" > "$WORK_DIR/config.json"

cp "$WORK_DIR/old.json" "$WORK_DIR/offer.json"
expect 4.3.3 "[applied] monitorcontrol 4.3.3" apply

offer '.monitorcontrol.team = "AAAAAAAAAA"'
expect 4.3.3 "the Apple team ID changed" apply
offer '.monitorcontrol.url = "https://github.com/evil/MonitorControl/releases/download/v9/MonitorControl.dmg"'
expect 4.3.3 "the download left github.com/MonitorControl" apply
# The old file under a new number: signed by the vendor, but not that version.
jq '.monitorcontrol.version = "99.0.0"' "$WORK_DIR/old.json" > "$WORK_DIR/offer.json"
expect 4.3.3 "the app is not version 99.0.0" apply

offer .
expect "$NEW" "[applied] monitorcontrol 4.3.3 -> $NEW" apply
expect 4.3.3 "[rolled back] monitorcontrol $NEW -> 4.3.3" rollback monitorcontrol
expect 4.3.3 "[held] monitorcontrol" apply
