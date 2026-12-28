#!/bin/sh
# Run the app copy step of a built system on a temporary folder.
# /Applications is never touched.
#   sh scripts/verify_nix_apps.sh [./result]
# The activation runs as root. With sudo this does too, as in CI. Without, only
# the folders of the copies stay writable, because rsync has to fill them.
set -eu

SYSTEM="$(CDPATH='' cd -- "${1:-./result}" && pwd -P)"
if [ ! -e "$SYSTEM/darwin-version.json" ]; then
  echo "[skip] only a Mac has app copies"
  exit 0
fi
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-nix-apps.XXXXXX")"
# The copies are read-only, so make them removable first.
trap 'chmod -R u+w "$TEST_ROOT"; rm -rf "$TEST_ROOT"' EXIT HUP INT TERM
FAIL=0
fail() {
  echo "[fail] $1" >&2
  FAIL=1
}

# The activation's line: PATH=... shell copy-apps.sh source '/Applications/Nix Apps'
STEP="$(grep -E "^PATH=[^ ]+ /nix/store/[^ ]+ /nix/store/[^ ]+copy-apps\.sh /nix/store/[^ ]+ '/Applications/Nix Apps'\$" "$SYSTEM/activate" || true)"
if [ -z "$STEP" ]; then
  echo "[fail] cannot find the app copy step in $SYSTEM/activate" >&2
  exit 1
fi
if grep -q 'rsyncFlags' "$SYSTEM/activate"; then
  fail "nix-darwin's own copy step still runs"
fi
if grep -Eq 'SystemPolicyAppBundles|SystemPolicySysAdminFiles|\.DS_Store' "$SYSTEM/activate"; then
  fail "activate still contains an old TCC reset or an app metadata write"
fi
APP_CHECK="$(sed -n "s|^\(/nix/store/[^ ]*-check-app-management\) '/Applications/Nix Apps'\$|\1|p" "$SYSTEM/activate")"
if [ ! -x "$APP_CHECK" ]; then
  fail "cannot find the generated app permission check"
  exit 1
fi
STEP_PATH="$(echo "$STEP" | cut -d ' ' -f 1 | cut -d = -f 2)"
STEP_SHELL="$(echo "$STEP" | cut -d ' ' -f 2)"
STEP_SCRIPT="$(echo "$STEP" | cut -d ' ' -f 3)"
if [ "$(id -u)" -ne 0 ]; then
  mkdir "$TEST_ROOT/bin"
  # shellcheck disable=SC2016 # the wrapper expands "$@"
  printf '#!/bin/sh\nexec %s "$@" --chmod=Du+w\n' "$(PATH="$STEP_PATH" command -v rsync)" > "$TEST_ROOT/bin/rsync"
  chmod +x "$TEST_ROOT/bin/rsync"
  STEP_PATH="$TEST_ROOT/bin:$STEP_PATH"
fi
copy() {
  PATH="$STEP_PATH" "$STEP_SHELL" "$STEP_SCRIPT" "$@"
}

SOURCE="$TEST_ROOT/source"
TARGET="$TEST_ROOT/Nix Apps"
set_old() {
  /usr/bin/find "$1" -exec /usr/bin/touch -h -t 197001020000 {} +
}
old_files() {
  /usr/bin/find "$1" ! -newermt '2001-01-01 00:00:01 UTC'
}
# Inode, mode, size, mtime, ctime, and name. The ctime shows any write.
snapshot() {
  (cd "$TARGET" && /usr/bin/find . -exec /usr/bin/stat -f '%i %Sp %z %m %c %N' {} + | sort)
}
inodes() {
  (cd "$TARGET" && /usr/bin/find . -exec /usr/bin/stat -f '%i %N' {} + | sort)
}
# The checksum of every file, the target of every link, and whether it can run.
content() {
  (
    cd "$1"
    /usr/bin/find . -type f -exec /usr/bin/cksum {} + | sort
    /usr/bin/find . -type f -perm +111 | sort
    /usr/bin/find . -type l -exec /usr/bin/stat -f '%N -> %Y' {} + | sort
  )
}
unchanged() {
  snapshot > "$TEST_ROOT/after"
  if ! diff "$TEST_ROOT/before" "$TEST_ROOT/after" > "$TEST_ROOT/diff"; then
    fail "$1"
    head -n 5 "$TEST_ROOT/diff" >&2
  fi
}
signed() {
  for app in "$TARGET"/*.app; do
    /usr/bin/codesign --verify --deep --strict "$app" 2> "$TEST_ROOT/out" ||
      fail "$1: $(head -n 1 "$TEST_ROOT/out")"
  done
}

# Run the permission check referenced by the generated activate, against a
# disposable pair of app bundles. The first is always writable.
PROBE="$TEST_ROOT/probe"
CHECK_APPS="$PROBE/Applications"
mkdir -p "$CHECK_APPS/A.app/Contents" "$CHECK_APPS/B.app/Contents"
printf 'existing Finder metadata\n' > "$CHECK_APPS/A.app/.DS_Store"
printf 'dummy bundle metadata\n' > "$CHECK_APPS/A.app/Contents/Info.plist"
cp "$CHECK_APPS/A.app/Contents/Info.plist" "$CHECK_APPS/B.app/Contents/Info.plist"
/usr/bin/xattr -w local.dotfiles.test retained "$CHECK_APPS/A.app/Contents/Info.plist"
set_old "$CHECK_APPS"

probe_snapshot() {
  (
    cd "$CHECK_APPS"
    /usr/bin/find . -exec /usr/bin/stat -f '%i %Sp %z %a %m %c %N' {} + | sort
    /usr/bin/find . -type f -exec /usr/bin/cksum {} + | sort
    /usr/bin/xattr -p local.dotfiles.test A.app/Contents/Info.plist
  )
}
check_probe() {
  probe_snapshot > "$PROBE/after"
  diff "$PROBE/before" "$PROBE/after" || fail "the permission check changed the apps"
}

probe_snapshot > "$PROBE/before"
"$APP_CHECK" "$CHECK_APPS"
"$APP_CHECK" "$CHECK_APPS"
check_probe

BLOCKED="$CHECK_APPS/B.app/Contents/Info.plist"
if [ "$(id -u)" -eq 0 ]; then
  # Root can bypass a Unix mode restriction, so try a dangling symlink.
  mv "$BLOCKED" "$PROBE/blocked"
  ln -s missing.plist "$BLOCKED"
else
  chmod a-w "$BLOCKED"
fi
probe_snapshot > "$PROBE/before"
if "$APP_CHECK" "$CHECK_APPS" > "$PROBE/error" 2>&1; then
  fail "the permission check continued after the second app was refused"
fi
grep -q 'B.app, aborting activation' "$PROBE/error" || fail "no actionable app permission error"
if grep -qF "$CHECK_APPS" "$PROBE/error"; then
  fail "the permission error exposed the full app path"
fi
check_probe
if [ "$(id -u)" -eq 0 ]; then
  unlink "$BLOCKED"
  mv "$PROBE/blocked" "$BLOCKED"
else
  chmod u+w "$BLOCKED"
fi
probe_snapshot > "$PROBE/before"
"$APP_CHECK" "$CHECK_APPS"
check_probe

mkdir "$CHECK_APPS/C.app"
ln -s missing-directory "$CHECK_APPS/C.app/Contents"
probe_snapshot > "$PROBE/before"
if "$APP_CHECK" "$CHECK_APPS" > "$PROBE/error" 2>&1; then
  fail "the permission check treated a dangling Contents symlink as missing"
fi
grep -q 'C.app, aborting activation' "$PROBE/error" || fail "no diagnostic for malformed Contents"
check_probe

# Three small signed apps of the system. Each has nested bundles.
mkdir "$SOURCE"
for app in AppCleaner Ghostty MonitorControl; do
  ln -s "$(readlink "$SYSTEM/Applications/$app.app")" "$SOURCE/$app.app"
done

copy --dry-run "$SOURCE" "$TARGET" > "$TEST_ROOT/out"
[ ! -e "$TARGET" ] || fail "a dry run created the folder"
grep -q 'Ghostty.app/Contents/MacOS/ghostty' "$TEST_ROOT/out" || fail "a dry run does not list new files"

# A failed sync may leave either part missing, or a bundle no longer in the source.
mkdir -p "$TARGET/AppCleaner.app" "$TARGET/Ghostty.app/Contents" "$TARGET/Obsolete.app"
snapshot > "$TEST_ROOT/before"
"$APP_CHECK" "$TARGET"
unchanged "checking incomplete apps changed the target before synchronization"
copy "$SOURCE" "$TARGET"
[ ! -e "$TARGET/Obsolete.app" ] || fail "synchronization left an obsolete incomplete app"
[ -z "$(old_files "$TARGET")" ] || fail "a new copy has old timestamps"
for app in AppCleaner Ghostty MonitorControl; do
  content "$SOURCE/$app.app" > "$TEST_ROOT/before"
  content "$TARGET/$app.app" | diff "$TEST_ROOT/before" - > /dev/null || fail "the copy of $app differs from its source"
done
[ -z "$(/usr/bin/find "$TARGET" -type f -perm +222)" ] || fail "a new copy is writable"
signed "a new copy"

snapshot > "$TEST_ROOT/before"
copy "$SOURCE" "$TARGET"
unchanged "a second run changed something"

# What nix-darwin's own step leaves behind: the same files with old timestamps.
set_old "$TARGET"
snapshot > "$TEST_ROOT/before"
inodes > "$TEST_ROOT/inodes"
copy --dry-run "$SOURCE" "$TARGET" > "$TEST_ROOT/out"
unchanged "a dry run changed old timestamps"
grep -q '^new timestamp: .*Ghostty.app$' "$TEST_ROOT/out" || fail "a dry run does not list old timestamps"
copy "$SOURCE" "$TARGET"
[ -z "$(old_files "$TARGET")" ] || fail "old timestamps were not repaired"
inodes | diff "$TEST_ROOT/inodes" - > /dev/null || fail "the repair copied files again"
signed "after the repair"
snapshot > "$TEST_ROOT/before"
copy "$SOURCE" "$TARGET"
unchanged "a run after the repair changed something"

# An upgrade in which every file keeps its size and its old timestamp, as in the
# Nix store.
APPS="$TEST_ROOT/apps"
APP=Example.app/Contents
HELPER="$APP/Frameworks/Example Helper.app/Contents"
release() {
  echo "$1" > "$APPS/$APP/MacOS/example"
  echo "$1" > "$APPS/$HELPER/MacOS/helper"
  chmod +x "$APPS/$APP/MacOS/example" "$APPS/$HELPER/MacOS/helper"
  set_old "$APPS"
}
mtime() {
  /usr/bin/stat -f %m "$TARGET/$1"
}
mkdir -p "$APPS/$APP/MacOS" "$APPS/$HELPER/MacOS"
echo same > "$APPS/$APP/Info.plist"
release 1
copy "$APPS" "$TARGET"
[ ! -e "$TARGET/Ghostty.app" ] || fail "a removed app stayed"
# Date the first version 2024, so the upgrade differs without waiting.
/usr/bin/find "$TARGET" -exec /usr/bin/touch -h -t 202401010000 {} +
before="$(mtime "$APP/Info.plist")"
release 2
copy "$APPS" "$TARGET"
[ "$(mtime "$APP/Info.plist")" = "$before" ] || fail "an upgrade touched an unchanged file"
for file in "$APP/MacOS/example" "$HELPER/MacOS/helper"; do
  [ "$(cat "$TARGET/$file")" = 2 ] || fail "an upgrade of the same size was missed: $file"
  [ "$(mtime "$file")" -gt "$before" ] || fail "an upgraded executable kept its time: $file"
done

[ "$FAIL" -ne 0 ] || echo "[ok] app checks leave no writes on success, refusal or retry; copies keep their signatures and update idempotently"
exit "$FAIL"
