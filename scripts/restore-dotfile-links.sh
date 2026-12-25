#!/bin/sh
# After leaving nix-darwin, point the dotfile links straight at the clone again.
# Home Manager's links reach the same files through the Nix store, so
# install.sh takes them for correct, and they break with the next garbage
# collection.
#   sh scripts/restore-dotfile-links.sh [--dry-run]
#
# Only links into a Home Manager generation are touched.
set -eu

DRY_RUN=0
[ "${1:-}" = "--dry-run" ] && DRY_RUN=1

# Any one link names the generation, which lists all of them.
GENERATION=""
for probe in .zshenv .gitconfig .config/fish; do
  case "$(readlink "$HOME/$probe" 2> /dev/null || true)" in
    /nix/store/*-home-manager-files/*)
      GENERATION="$(readlink "$HOME/$probe")"
      GENERATION="${GENERATION%"/$probe"}"
      break
      ;;
  esac
done
if [ -z "$GENERATION" ]; then
  echo "[ok] no Home Manager links in $HOME"
  exit 0
fi

# Where a link leads once it leaves the Nix store. Fails when it ends inside the
# store, at a file of Home Manager's own.
outside_store() {
  target="$(readlink "$1")"
  while :; do
    case "$target" in
      /nix/store/*) target="$(readlink "$target")" || return 1 ;;
      *) break ;;
    esac
  done
  printf '%s\n' "$target"
}

(cd "$GENERATION" && find . -type l -o -type f) | sed 's#^\./##' | while IFS= read -r name; do
  link="$HOME/$name"
  case "$(readlink "$link" 2> /dev/null || true)" in
    /nix/store/*-home-manager-files/"$name") ;;
    *) continue ;;
  esac
  if source="$(outside_store "$link")"; then
    echo "$name -> $source"
    [ "$DRY_RUN" -eq 1 ] || ln -sfn "$source" "$link"
  else
    echo "$name: removed, it was Home Manager's own file"
    [ "$DRY_RUN" -eq 1 ] || rm "$link"
  fi
done
