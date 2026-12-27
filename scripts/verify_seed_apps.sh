#!/bin/sh
# Try `dotfiles-seed` with a real download (Discord, 12 MB) and a throwaway
# applications folder and HOME. /Applications is neither read nor written.
#   sh scripts/verify_seed_apps.sh [<dotfiles-seed binary>]
set -eu
cd "$(dirname "$0")/.."

if [ "$(uname -s 2> /dev/null || echo unknown)" != Darwin ]; then
  echo "[skip] seed app placement is macOS-only"
  exit 0
fi
WORK_DIR="$(cd "$(mktemp -d "${TMPDIR:-/tmp}/seed-apps.XXXXXX")" && pwd -P)"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM
BIN="${1:-$(nix build --no-link --print-out-paths '.#dotfiles-seed')/bin/dotfiles-seed}"
APPS="$WORK_DIR/Applications"
LIST="$WORK_DIR/list.tsv"
TEAM=53Q6R32WPB
ID=com.hnc.Discord

fail() {
  echo "[fail] $*" >&2
  cat "$WORK_DIR/out" >&2
  exit 1
}
row() { printf '%s\t%s\t%s\t%s\n' "$@"; }
# run <exit code> <command...>; the output is in $WORK_DIR/out.
run() {
  want="$1" got=0
  shift
  env -i HOME="$WORK_DIR/home" TMPDIR="$WORK_DIR" SEED_DIR="$APPS" SEED_LIST="$LIST" "$@" > "$WORK_DIR/out" 2>&1 || got=$?
  [ "$got" = "$want" ] || fail "$*: exit code $got, not $want"
  [ -z "$(find "$APPS" -maxdepth 1 -name '.dotfiles-seed.*')" ] || fail "$*: left its staging folder"
}
said() { grep -qF "$1" "$WORK_DIR/out" || fail "no \"$1\""; }
reset() {
  rm -rf "$APPS"
  mkdir -p "$APPS" "$WORK_DIR/home"
}
# An app of another version that somebody already uses.
existing() {
  mkdir -p "$1/Contents"
  printf '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>%s</string></dict></plist>\n' "$2" > "$1/Contents/Info.plist"
}
snapshot() { (cd "$APPS" && find . -exec stat -f '%N %m %i %p' {} + | sort) > "$WORK_DIR/$1"; }
unchanged() {
  snapshot after
  cmp -s "$WORK_DIR/before" "$WORK_DIR/after" || fail "$1: an installed app changed"
  echo "[ok] $1"
}

row discord Discord.app "$TEAM" "$ID" > "$LIST"
for present in "Discord.app $ID" "Discord.app another.app" "Old Name.app $ID"; do
  reset
  existing "$APPS/${present%.app *}.app" "${present##* }"
  snapshot before
  run 0 "$BIN" place
  unchanged "keeps ${present%.app *}.app with the ID ${present##* }"
done
reset
ln -s /nonexistent "$APPS/Discord.app"
snapshot before
run 0 "$BIN" place
unchanged "keeps a link that leads nowhere"

reset
snapshot before
run 0 "$BIN" plan
said "[place] discord"
unchanged "plan changes nothing"

# Broken seeds before and after a good one.
{
  row nothing Nothing.app "$TEAM" nothing
  row discord Wrong.app "$TEAM" wrong
  row discord Discord.app "$TEAM" "$ID"
  row discord Discord-team.app AAAAAAAAAA other
} > "$LIST"
run 1 "$BIN" place
said "[ok] discord"
said "left out: nothing discord discord"
[ "$(ls "$APPS")" = Discord.app ] || fail "placed something else"
codesign --verify --deep --strict "$APPS/Discord.app" || fail "the signature is broken"
[ -w "$APPS/Discord.app/Contents/MacOS/Discord" ] || fail "its updater could not replace it"
[ "$(stat -f %Su "$APPS/Discord.app")" = "$(id -un)" ] || fail "it belongs to someone else"
touch -t 200101020000 "$WORK_DIR/start"
[ -z "$(find "$APPS/Discord.app" ! -newer "$WORK_DIR/start")" ] || fail "it keeps the 1970 time of the store"
echo "[ok] places a missing app and leaves out the broken ones"

row discord Discord.app "$TEAM" "$ID" > "$LIST"
snapshot before
run 0 "$BIN" place
unchanged "a second run changes nothing"

row discord Discord.app AAAAAAAAAA "$ID" > "$LIST"
reset
run 1 "$BIN" place
[ -z "$(ls -A "$APPS")" ] || fail "placed an app of another team"
row discord Discord.app "$TEAM" some.other.id > "$LIST"
run 1 "$BIN" place
said "unknown bundle ID"
[ -z "$(ls -A "$APPS")" ] || fail "placed an app with another ID"
echo "[ok] refuses another team and another bundle ID"

# A typo must fail before any seed is checked, even beside a valid name.
row discord Discord.app "$TEAM" "$ID" > "$LIST"
run 2 "$BIN" check unknown
said "unknown seed: unknown"
run 2 "$BIN" check discord unknown
said "unknown seed: unknown"
if grep -qF "[ok] discord" "$WORK_DIR/out"; then
  fail "checked a seed before rejecting the invalid selection"
fi
run 0 "$BIN" check discord
said "[ok] discord: builds"
row missing Missing.app "$TEAM" missing >> "$LIST"
run 1 "$BIN" check
said "[ok] discord: builds"
said "[fail] missing"
echo "[ok] rejects unknown seed names and checks every seed without arguments"

# A later seed must see apps placed earlier in the same run, even under another name.
reset
{
  row discord Discord.app "$TEAM" "$ID"
  row duplicate Renamed.app "$TEAM" "$ID"
} > "$LIST"
run 0 "$BIN" place
[ "$(ls -A "$APPS")" = Discord.app ] || fail "placed a second bundle with the same ID"
echo "[ok] keeps a bundle placed earlier in the same run"

# The launcher must find bundles that placement keeps, including renamed ones.
launcher="Contents/Resources/bin/discord"
make_launcher() {
  existing "$1" "$ID"
  mkdir -p "$(dirname "$1/$launcher")"
  # shellcheck disable=SC2016 # The launcher stub expands its own argument.
  printf '%s\n' '#!/bin/sh' 'printf "ran: %s\n" "$1"' > "$1/$launcher"
  chmod +x "$1/$launcher"
}

reset
row discord Discord.app "$TEAM" "$ID" > "$LIST"
for app in "$WORK_DIR/home/Applications/Discord.app" "$APPS/Group/Renamed.app"; do
  make_launcher "$app"
  run 0 "$BIN" plan
  said "[keep] discord: $app"
  existing "$APPS/Discord.app" other.id
  run 0 "$BIN" run Discord.app "$ID" "$launcher" -- "argument with spaces"
  said "ran: argument with spaces"
  rm -rf "$app" "$APPS/Discord.app"
done
make_launcher "$APPS/Former.app"
run 0 "$BIN" run Discord.app other.id "$launcher" Former.app -- "former name"
said "ran: former name"
rm -rf "$APPS/Former.app"
run 127 "$BIN" run Discord.app "$ID" "$launcher" --
echo "[ok] launches in the home folder, under renamed or former names, and reports a missing executable"

# The user installs the app by hand while its seed is being built.
reset
row discord Discord.app "$TEAM" "$ID" > "$LIST"
mkdir "$WORK_DIR/race"
{
  echo '#!/bin/sh'
  echo "$(command -v nix) \"\$@\" || exit 1"
  echo "mkdir -p '$APPS/Discord.app' || exit 1"
  echo "if [ -e '$WORK_DIR/race/with-file' ]; then echo mine > '$APPS/Discord.app/file'; fi"
} > "$WORK_DIR/race/nix"
chmod +x "$WORK_DIR/race/nix"
sed "s|^export PATH=\"|&$WORK_DIR/race:|" "$BIN" > "$WORK_DIR/race/dotfiles-seed"
run 1 sh "$WORK_DIR/race/dotfiles-seed" place
[ -d "$APPS/Discord.app" ] && [ -z "$(ls -A "$APPS/Discord.app")" ] ||
  fail "replaced an empty directory that appeared meanwhile"
echo "[ok] does not replace an empty directory that appears meanwhile"

reset
touch "$WORK_DIR/race/with-file"
run 1 sh "$WORK_DIR/race/dotfiles-seed" place
[ "$(ls -A "$APPS/Discord.app")" = file ] || fail "changed an app that appeared meanwhile"
echo "[ok] does not replace an app that appears meanwhile"
