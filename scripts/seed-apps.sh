#!/usr/bin/env bash
# Put self-updating apps into /Applications once; from then on each app updates
# itself. `dotfiles-seed` (nix/packages/dotfiles-seed.nix) runs this with its lists.
#   dotfiles-seed place      place every app that is missing
#   dotfiles-seed plan       say what `place` would do, and change nothing
#   dotfiles-seed check [<app>...]   build and check seeds without placing them
# An app counts as installed when something has its name, or when an app with its
# bundle ID is there under another name. An installed app is never touched. An app
# that fails is reported and left out, and the others go on.
set -uo pipefail

DIR="${SEED_DIR:-/Applications}"

bundle_id() { /usr/bin/plutil -extract CFBundleIdentifier raw -o - "$1/Contents/Info.plist" 2> /dev/null; }

# "<bundle ID><tab><path>" of every app that is already on this Mac.
list_installed() {
  local app id
  for app in "$DIR"/*.app "$DIR"/*/*.app "$HOME"/Applications/*.app "$HOME"/Applications/*/*.app; do
    [ -d "$app" ] && id="$(bundle_id "$app")" && printf '%s\t%s\n' "$id" "$app"
  done
}

# Print the first usable bundle, preferring the given names before bundle IDs.
# Placement passes an empty executable so even a broken link reserves its name.
find_installed() {
  local ids="$1" executable="$2" name path installed id found_id
  shift 2
  for name in "$@"; do
    path="$DIR/$name"
    if [ -n "$executable" ]; then
      [ -x "$path/$executable" ] || continue
    elif [ ! -e "$path" ] && [ ! -L "$path" ]; then
      continue
    fi
    printf '%s\n' "$path"
    return
  done

  installed="$(list_installed)"
  for id in ${ids//,/ }; do
    while IFS=$'\t' read -r found_id path; do
      [ "$found_id" = "$id" ] || continue
      [ -z "$executable" ] || [ -x "$path/$executable" ] || continue
      printf '%s\n' "$path"
      return
    done <<< "$installed"
  done
  return 1
}

run_app() {
  [ "$#" -ge 4 ] || return 2
  local app="$1" ids="$2" executable="$3" path
  local -a names=("$app")
  shift 3
  while [ "$#" -gt 0 ] && [ "$1" != -- ]; do
    names+=("$1")
    shift
  done
  [ "$#" -gt 0 ] || return 2
  shift

  if path="$(find_installed "$ids" "$executable" "${names[@]}")"; then
    exec "$path/$executable" "$@"
  fi
  echo "$app: could not find $executable" >&2
  return 127
}

if [ "${1:-}" = run ]; then
  shift
  run_app "$@"
  exit $?
fi

: "${SEED_LIST:?}" "${SEED_RECIPE:?}" "${SEED_NIXPKGS:?}"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-seed.XXXXXX")" || exit 1
STAGING=""
cleanup() {
  [ -z "$STAGING" ] || rm -rf "$STAGING"
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT
trap 'exit 130' HUP INT TERM

# The team's Developer ID signature and Apple's notarization. Downloads by Nix carry no
# quarantine mark, so macOS would not check the notarization at the first start.
verify() {
  local app="$1" team="$2" verdict
  /usr/bin/codesign --verify --deep --strict \
    -R="anchor apple generic and certificate leaf[subject.OU] = \"$team\" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists" \
    "$app" || return 1
  verdict="$(/usr/sbin/spctl --assess --type execute --verbose=2 "$app" 2>&1)" || {
    echo "$verdict" >&2
    return 1
  }
  # With Gatekeeper off, spctl accepts everything and says so in an extra field.
  grep -qx 'source=Notarized Developer ID' <<< "$verdict" && ! grep -q 'override=' <<< "$verdict"
}

# Builds a seed and prints the path of the checked app in the store.
build() {
  local name="$1" app="$2" team="$3" ids="$4" out id
  # The recipe checks signature, team, and version (nix/packages/apps.nix).
  if ! out="$(nix --extra-experimental-features nix-command build --max-jobs 1 --cores 2 --no-link --print-out-paths \
    --file "$SEED_RECIPE" --argstr nixpkgs "$SEED_NIXPKGS" --argstr name "$name" 2> "$WORK_DIR/build")"; then
    grep -E 'error|HTTP|curl:|hash mismatch|not version' "$WORK_DIR/build" | head -n 5 >&2
    return 1
  fi
  id="$(bundle_id "$out/Applications/$app")"
  case ",$ids," in
    *",$id,"*) ;;
    *)
      echo "$app has the unknown bundle ID $id" >&2
      return 1
      ;;
  esac
  verify "$out/Applications/$app" "$team" || return 1
  echo "$out/Applications/$app"
}

place() {
  local name="$1" app="$2" team="$3" ids="$4" built
  built="$(build "$name" "$app" "$team" "$ids")" || return 1
  STAGING="$(mktemp -d "$DIR/.dotfiles-seed.XXXXXX")" || return 1
  /usr/bin/ditto "$built" "$STAGING/$app" || return 1
  # The app's own updater runs as this user and must be able to replace it.
  chmod -R u+w,go-w "$STAGING/$app" || return 1
  # Store files date from 1970, and LaunchServices then misses the app's next
  # upgrade and can refuse to open it (nix-darwin issue 1842).
  /usr/bin/find "$STAGING/$app" -exec /usr/bin/touch -h {} + || return 1
  verify "$STAGING/$app" "$team" || return 1
  # A concurrent installer may have reserved even an empty destination.
  "${SEED_RENAME:?}" "$STAGING/$app" "$DIR/$app" || return 1
}

command="${1:-}"
[ $# -eq 0 ] || shift
case "$command" in
  place | plan | check) ;;
  *)
    echo "usage: dotfiles-seed place | plan | check [<app>...]" >&2
    exit 2
    ;;
esac

if [ "$command" = check ] && [ "$#" -gt 0 ]; then
  known_names="$(cut -f 1 "$SEED_LIST")" || exit 1
  for requested in "$@"; do
    if [[ -z "$requested" || "$requested" == *$'\n'* ]] || ! grep -qxF -e "$requested" <<< "$known_names"; then
      echo "[fail] unknown seed: $requested" >&2
      exit 2
    fi
  done
  requested_names="$(printf '%s\n' "$@")"
fi

FAILED=""
while IFS=$'\t' read -r name app team ids <&3; do
  if [ "$command" = check ]; then
    [ $# -eq 0 ] || grep -qxF -e "$name" <<< "$requested_names" || continue
    if build "$name" "$app" "$team" "$ids" > /dev/null < /dev/null; then
      echo "[ok] $name: builds, signed by $team, notarized"
    else
      echo "[fail] $name" >&2
      FAILED="$FAILED $name"
    fi
  elif present="$(find_installed "$ids" "" "$app")"; then
    [ "$command" = place ] || echo "[keep] $name: $present"
  elif [ "$command" = plan ]; then
    echo "[place] $name: $DIR/$app"
  else
    echo "placing $app"
    if place "$name" "$app" "$team" "$ids" < /dev/null; then
      echo "[ok] $name: $DIR/$app"
    else
      echo "[fail] $name was not placed; \`just update seed/$name\` moves it to a newer version" >&2
      FAILED="$FAILED $name"
    fi
    [ -z "$STAGING" ] || rm -rf "$STAGING"
    STAGING=""
  fi
done 3< "$SEED_LIST"
[ -z "$FAILED" ] || {
  echo "[fail] left out:$FAILED" >&2
  exit 1
}
