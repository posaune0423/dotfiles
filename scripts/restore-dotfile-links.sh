#!/bin/sh
# After leaving nix-darwin, point the dotfile links straight at the clone again.
# Home Manager's links reach the same files through the Nix store, so
# install.sh takes them for correct, and they break with the next garbage
# collection.
#   sh scripts/restore-dotfile-links.sh [--dry-run] [./result]
#
# The build names the links to look at. Only links into a Home Manager
# generation are touched, and one that leads nowhere is kept and reported.
set -eu

DRY_RUN=0
if [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
  shift
fi
RESULT="${1:-./result}"
if ! SYSTEM="$(CDPATH='' cd -- "$RESULT" 2> /dev/null && pwd -P)"; then
  echo "[fail] $RESULT is not a build; run this where you ran just nix-build" >&2
  exit 1
fi
TABLE="$(nix-store --query --requisites "$SYSTEM" | grep -e '-dotfiles-links\.tsv$' || true)"
if [ ! -r "$TABLE" ]; then
  echo "[fail] $RESULT has no list of dotfile links" >&2
  exit 1
fi
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-restore-links.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM

# The generation $HOME/$1 links into; fails for any other link or file.
generation_of() {
  case "$(readlink "$HOME/$1" 2> /dev/null || true)" in
    /nix/store/*-home-manager-files/"$1") ;;
    *) return 1 ;;
  esac
  generation="$(readlink "$HOME/$1")"
  printf '%s\n' "${generation%"/$1"}"
}

# A generation also links files of Home Manager's own, which the table lacks.
cut -f 1 "$TABLE" > "$WORK_DIR/table"
while IFS= read -r name; do
  generation_of "$name" || true
done < "$WORK_DIR/table" | sort -u > "$WORK_DIR/generations"
{
  cat "$WORK_DIR/table"
  while IFS= read -r generation; do
    [ -d "$generation" ] || continue
    (cd "$generation" && find . \( -type l -o -type f \)) | sed 's#^\./##'
  done < "$WORK_DIR/generations"
} | sort -u > "$WORK_DIR/names"

# The first path outside the store, or the last one inside it.
destination() {
  target="$(readlink "$1")"
  while :; do
    case "$target" in
      /nix/store/*) next="$(readlink "$target")" || break ;;
      *) break ;;
    esac
    target="$next"
  done
  printf '%s\n' "$target"
}

while IFS= read -r name; do
  generation_of "$name" > /dev/null || continue
  link="$HOME/$name"
  target="$(destination "$link")"
  case "$target" in
    /nix/store/*)
      if [ -e "$target" ]; then
        echo "$name: removed, it was Home Manager's own file"
        [ "$DRY_RUN" -eq 1 ] || rm "$link"
      else
        echo "[warn] $name: kept, but $target no longer exists" >&2
        echo "$name" >> "$WORK_DIR/broken"
      fi
      ;;
    *)
      echo "$name -> $target"
      [ "$DRY_RUN" -eq 1 ] || ln -sfn "$target" "$link"
      ;;
  esac
done < "$WORK_DIR/names"

if [ -s "$WORK_DIR/broken" ]; then
  echo "[fail] the links above are broken; docs/nix-migration.md, step 1, says how to replace them" >&2
  exit 1
fi
[ "$DRY_RUN" -eq 0 ] || exit 0

LEFT=0
while IFS= read -r name; do
  if generation_of "$name" > /dev/null; then LEFT=$((LEFT + 1)); fi
done < "$WORK_DIR/names"
if [ "$LEFT" -ne 0 ]; then
  echo "[fail] $LEFT links still lead through Home Manager; run this again" >&2
  exit 1
fi
echo "[ok] no Home Manager links left in $HOME"
