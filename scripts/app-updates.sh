#!/bin/sh
# The steps of .github/workflows/app-updates.yml, so they also run by hand.
#   sh scripts/app-updates.sh find <report file>         bump every app in apps.json that passes the check
#   sh scripts/app-updates.sh key <folder> <merge>       name what find left in the folder, to recognize it later
#   sh scripts/app-updates.sh prune <report file>        build what changed; take back what does not build
#   sh scripts/app-updates.sh build                      build every app in apps.json with the same checks
#   sh scripts/app-updates.sh gate <base> <head commit>  check a proposed commit and build its apps
# Run it from a clean checkout of the base branch. find and prune add a line to
# the report for each app they leave out.
set -eu
cd "$(dirname "$0")/.."
LOCK=nix/packages/apps.json
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/app-updates.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM

run_ts() { bun --no-env-file --no-install "$@"; }

# The recipe checks signature, team, and version. spctl also asks for Apple's
# notarization, which Nix cannot do inside a build.
build() {
  nix build --max-jobs 1 --print-build-logs --out-link "$WORK_DIR/$1" ".#$1" &&
    /usr/sbin/spctl --assess --type execute --verbose=2 "$WORK_DIR/$1/Applications/"*.app > "$WORK_DIR/spctl" 2>&1 &&
    cat "$WORK_DIR/spctl" &&
    # With Gatekeeper off, spctl accepts everything and says so in an extra field.
    grep -qx 'source=Notarized Developer ID' "$WORK_DIR/spctl" && ! grep -q 'override=' "$WORK_DIR/spctl"
}

leave_out() {
  echo "::warning::$1: $2"
  echo "- \`$1\`: $2" >> "$REPORT"
}

case "${1:-}" in
  find)
    REPORT="$2"
    run_ts scripts/nix-bump.ts apps > "$WORK_DIR/apps"
    while read -r app; do
      cp "$LOCK" "$WORK_DIR/before"
      if ! run_ts scripts/nix-bump.ts "$app" < /dev/null; then
        cp "$WORK_DIR/before" "$LOCK"
        leave_out "$app" "nix-bump failed"
      elif ! cmp -s "$LOCK" "$WORK_DIR/before" &&
        ! run_ts scripts/app-update-check.ts --files "$WORK_DIR/before" "$LOCK" < /dev/null; then
        cp "$WORK_DIR/before" "$LOCK"
        leave_out "$app" "the update needs a person (see the log)"
      fi
    done < "$WORK_DIR/apps"
    ;;
  key)
    # The versions and all that judges them: another recipe or check means new work.
    {
      echo "merge=$3"
      cat "$2/apps.json"
      [ ! -f "$2/left-out.md" ] || cat "$2/left-out.md"
      git rev-parse HEAD:nix/packages/apps.nix HEAD:nix/packages/signed-by.nix HEAD:flake.lock \
        HEAD:scripts/app-updates.sh HEAD:scripts/app-update-check.ts HEAD:.github/workflows/app-updates.yml
    } > "$WORK_DIR/key"
    echo "app-updates-$(git hash-object "$WORK_DIR/key")"
    ;;
  prune)
    REPORT="$2"
    git show "HEAD:$LOCK" > "$WORK_DIR/base"
    cmp -s "$LOCK" "$WORK_DIR/base" && exit 0
    run_ts scripts/app-update-check.ts --files "$WORK_DIR/base" "$LOCK" > "$WORK_DIR/changed"
    while read -r app; do
      if ! build "$app" < /dev/null; then
        jq --arg app "$app" --slurpfile base "$WORK_DIR/base" '.[$app] = $base[0][$app]' "$LOCK" > "$WORK_DIR/pruned"
        cp "$WORK_DIR/pruned" "$LOCK"
        leave_out "$app" "the build or its signature check failed"
      fi
    done < "$WORK_DIR/changed"
    ;;
  build)
    run_ts scripts/nix-bump.ts apps > "$WORK_DIR/apps"
    while read -r app; do
      build "$app" < /dev/null || {
        echo "[fail] $app" >&2
        exit 1
      }
    done < "$WORK_DIR/apps"
    ;;
  gate)
    if [ "$(git rev-parse HEAD)" != "$2" ] || ! git diff --quiet HEAD; then
      echo "[refused] the checkout is not the clean base $2" >&2
      exit 1
    fi
    run_ts scripts/app-update-check.ts "$2" "$3" > "$WORK_DIR/changed"
    trap 'git checkout --quiet HEAD -- "$LOCK"; rm -rf "$WORK_DIR"' EXIT HUP INT TERM
    git show "$3:$LOCK" > "$LOCK"
    while read -r app; do
      build "$app" < /dev/null || {
        echo "[refused] $app does not build with the checks of the base" >&2
        exit 1
      }
    done < "$WORK_DIR/changed"
    echo "[ok] $(tr '\n' ' ' < "$WORK_DIR/changed")may be merged without a person"
    ;;
  *)
    sed -n '3,7s/^# *//p' "$0" >&2
    exit 2
    ;;
esac
