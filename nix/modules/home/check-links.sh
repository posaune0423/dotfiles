#!/bin/sh
# Refuse to link over anything but our own links. $2 lists `target<TAB>source`:
# a path below $HOME and the path below the dotfiles clone ($1) it links to.
# Allowed: nothing there yet, the link install.sh makes, or a Home Manager link.
set -eu

CHECKOUT="$1"
TABLE="$2"
FAIL=0

while IFS="$(printf '\t')" read -r target source; do
  path="$HOME/$target"
  if [ -L "$path" ]; then
    case "$(readlink "$path")" in
      "$CHECKOUT/$source" | /nix/store/*-home-manager-files/*) continue ;;
    esac
  elif [ ! -e "$path" ]; then
    continue
  fi
  echo "$path is not a link into $CHECKOUT, so no link was changed" >&2
  echo "  keep its content: copy it over $CHECKOUT/$source, then move $path away" >&2
  FAIL=1
done < "$TABLE"

exit "$FAIL"
