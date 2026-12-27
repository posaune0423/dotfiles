#!/bin/sh
# Check scripts/open-login-app.sh with throwaway apps. `open` and `lsappinfo`
# are stubs, so nothing starts. macOS-only (needs plutil and lsappinfo).
set -eu

REPO_ROOT="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
SCRIPT="$REPO_ROOT/scripts/open-login-app.sh"

if [ "$(uname -s 2> /dev/null || echo unknown)" != "Darwin" ]; then
  echo "[skip] login apps are macOS-only"
  exit 0
fi

TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-login-apps.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT HUP INT TERM

fail() {
  echo "[fail] $*" >&2
  exit 1
}

make_app() {
  mkdir -p "$1/Contents"
  plutil -create xml1 "$1/Contents/Info.plist"
  plutil -insert CFBundleIdentifier -string "$2" "$1/Contents/Info.plist"
}

mkdir -p "$TEST_ROOT/bin" "$TEST_ROOT/nix apps" "$TEST_ROOT/apps" "$TEST_ROOT/home/Applications"
cat > "$TEST_ROOT/bin/open" << 'STUB'
#!/bin/sh
[ "$#" -eq 3 ] && [ "$1" = -g ] && [ "$2" = -a ] || exit 2
printf '%s\n' "$3" >> "$TEST_ROOT/opened"
STUB
# Prints one line for a running app and nothing for others, like the real one.
cat > "$TEST_ROOT/bin/lsappinfo" << 'STUB'
#!/bin/sh
[ ! -f "$TEST_ROOT/lookup-failed" ] || exit 1
grep -qxF "$*" "$TEST_ROOT/running" && echo 'ASN:0x0-0x1-"App":'
exit 0
STUB
chmod +x "$TEST_ROOT/bin/open" "$TEST_ROOT/bin/lsappinfo"
for name in ActivityWatch superwhisper; do
  make_app "$TEST_ROOT/nix apps/$name.app" "test.$name"
  make_app "$TEST_ROOT/apps/$name.app" "test.$name"
done
make_app "$TEST_ROOT/apps/Two Words.app" test.words
make_app "$TEST_ROOT/home/Applications/User Only.app" test.user
make_app "$TEST_ROOT/apps/Broken.app" test.broken
rm "$TEST_ROOT/apps/Broken.app/Contents/Info.plist"

run() {
  env -i HOME="$TEST_ROOT/home" TEST_ROOT="$TEST_ROOT" PATH="$TEST_ROOT/bin:/usr/bin:/bin:/usr/sbin:/sbin" \
    /bin/sh "$SCRIPT" "$1" "$TEST_ROOT/nix apps" "$TEST_ROOT/apps" "$TEST_ROOT/home/Applications"
}

# expect <name> <what open gets, or nothing>
expect() {
  : > "$TEST_ROOT/opened"
  run "$1" > /dev/null || fail "$1: exit $?"
  [ "$(cat "$TEST_ROOT/opened")" = "$2" ] || fail "$1: open got '$(cat "$TEST_ROOT/opened")', not '$2'"
}

: > "$TEST_ROOT/running"
expect ActivityWatch "$TEST_ROOT/nix apps/ActivityWatch.app"
expect superwhisper "$TEST_ROOT/nix apps/superwhisper.app"
expect "Two Words" "$TEST_ROOT/apps/Two Words.app"
expect "User Only" "$TEST_ROOT/home/Applications/User Only.app"
expect Missing ""
printf '%s\n' 'find bundleid=test.ActivityWatch' 'find bundleid=test.superwhisper' > "$TEST_ROOT/running"
expect ActivityWatch ""
expect superwhisper ""
echo "[ok] chooses the Nix copies of ActivityWatch and superwhisper and skips running bundles by ID"
echo "[ok] tries system and user folders in order, skips missing apps, and requests background launch"

: > "$TEST_ROOT/opened"
if run Broken > /dev/null 2>&1; then
  fail "an app without a bundle ID passed"
fi
[ ! -s "$TEST_ROOT/opened" ] || fail "an app without a bundle ID was opened"
echo "[ok] an app whose bundle ID cannot be read is not opened"

touch "$TEST_ROOT/lookup-failed"
if run ActivityWatch > /dev/null 2>&1; then
  fail "a failed lookup was ignored"
fi
[ ! -s "$TEST_ROOT/opened" ] || fail "opened an app after the running-app lookup failed"
echo "[ok] a failed running-app lookup leaves the app closed"

# The real command must stay silent for an app that is not running.
[ -z "$(/usr/bin/lsappinfo find bundleid=test.dotfiles.not-running)" ] ||
  fail "lsappinfo prints something for an app that is not running"
echo "[ok] lsappinfo prints nothing for an app that is not running"
