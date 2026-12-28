#!/bin/sh
# Refuse to link over anything but our own links. $2 lists `target<TAB>source`:
# a path below $HOME and the path below the dotfiles clone ($1) it links to.
# Allowed: nothing there yet, a direct checkout link, or a Home Manager link.
# $3 may list previous checkout sources for links that moved.
set -eu

CHECKOUT="$1"
TABLE="$2"
PREVIOUS="${3:-}"
FAIL=0

TAB="$(printf '\t')"
NEWLINE='
'
while IFS="$TAB" read -r target source; do
  path="$HOME/$target"
  if [ -L "$path" ]; then
    # Preserve trailing newlines in the destination for the check below.
    link="$(readlink -n "$path" && printf '.')"
    link="${link%.}"
    case "$link" in
      *"$NEWLINE"* | *"$TAB"*) ;;
      "$CHECKOUT/$source" | /nix/store/*-home-manager-files/*) continue ;;
      "$CHECKOUT/"*)
        if [ -n "$PREVIOUS" ] && grep -Fqx "$target$TAB${link#"$CHECKOUT/"}" "$PREVIOUS"; then
          continue
        fi
        ;;
    esac
  elif [ ! -e "$path" ]; then
    continue
  fi
  echo "$path is not a link into $CHECKOUT, so no link was changed" >&2
  echo "  keep its content: copy it over $CHECKOUT/$source, then move $path away" >&2
  FAIL=1
done < "$TABLE"

exit "$FAIL"
