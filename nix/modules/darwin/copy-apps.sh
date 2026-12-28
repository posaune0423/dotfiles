#!/bin/sh
# Make $2 an exact, read-only copy of the apps in $1, dated now instead of with
# the Nix store's 1970 timestamps. --dry-run lists what would change and writes
# nothing.
#   copy-apps.sh [--dry-run] <source folder> <target folder>
set -eu

# 2001-01-01 00:00:00 UTC, where Apple's clock starts. LaunchServices ignores
# the time of an executable that it registered with this date or an older one.
OLD='@978307200'

DRY_RUN=
if [ "$1" = --dry-run ]; then
  DRY_RUN=1
  shift
fi
SOURCE="$1"
TARGET="$2"

# The options of nix-darwin's own copy step, plus --no-times.
# --checksum: every file in the store has the same time, so rsync has to compare
#   contents. It neither copies nor touches an unchanged file.
# --copy-unsafe-links: turns the links to apps in the store into real folders
#   and keeps the relative links inside an app.
set -- --checksum --copy-unsafe-links --archive --no-times --delete --chmod=-w --no-group --no-owner
if [ -n "$DRY_RUN" ]; then
  rsync --dry-run --itemize-changes "$@" "$SOURCE/" "$TARGET"
  [ ! -d "$TARGET" ] || find "$TARGET" ! -newermt "$OLD" -printf 'new timestamp: %p\n'
  exit 0
fi
mkdir -p "$TARGET"
if ! rsync "$@" "$SOURCE/" "$TARGET"; then
  echo "[fail] app synchronization failed; check the rsync error before retrying activation" >&2
  exit 1
fi

# rsync leaves the old time on unchanged files that nix-darwin's own step
# copied. A code signature does not cover timestamps.
find "$TARGET" ! -newermt "$OLD" -exec touch --no-dereference --no-create {} +
