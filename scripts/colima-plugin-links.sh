#!/bin/sh
set -eu

docker_dir="$HOME/.docker"
plugins="$docker_dir/cli-plugins"
backup="$docker_dir/.dotfiles-colima-plugin-backup"
action="${1:-}"

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

exists() {
  [ -e "$1" ] || [ -L "$1" ]
}

check_directory() {
  if [ -L "$1" ] || { [ -e "$1" ] && [ ! -d "$1" ]; }; then
    fail "Expected a directory or an absent path: $1"
  fi
}

temporary_link() {
  [ -L "$1" ] || return 1
  target=$(readlink "$1")
  prefix="$HOME/.local/state/colima-nix."
  suffix="/roots/$kind/bin/docker-$kind"
  case "$target" in
    "$prefix"*"$suffix")
      root="${target#"$prefix"}"
      root="${root%"$suffix"}"
      case "$root" in
        '' | *[!a-zA-Z0-9._-]*) return 1 ;;
        *) return 0 ;;
      esac
      ;;
    *) return 1 ;;
  esac
}

case "$action" in
  check | migrate | restore) ;;
  *) fail "Usage: sh $0 {check|migrate|restore}" ;;
esac
check_directory "$docker_dir"
check_directory "$plugins"
if [ "$action" != check ]; then
  check_directory "$backup"
fi

# Preflight both slots before moving either one.
for kind in compose buildx; do
  name="docker-$kind"
  live="$plugins/$name"
  saved="$backup/$name"
  case "$action" in
    check)
      exists "$live" || continue
      if [ -L "$live" ]; then
        target=$(readlink "$live")
        for generation in "${2:-}" "${3:-}"; do
          if [ -n "$generation" ] && [ "$target" = "$generation/.docker/cli-plugins/$name" ] &&
            [ -L "$target" ]; then
            continue 2
          fi
        done
      fi
      fail "Plugin target already exists: $live. See docs/colima.md for migration."
      ;;
    migrate)
      if exists "$saved" && ! temporary_link "$saved"; then
        fail "Unrecognized migration backup: $saved"
      fi
      exists "$live" || continue
      if [ -L "$live" ] && [ -x "$live" ]; then
        case "$(readlink "$live")" in
          /nix/store/*-home-manager-files/.docker/cli-plugins/"$name") continue ;;
        esac
      fi
      if exists "$saved" || ! temporary_link "$live" || [ ! -f "$live" ] || [ ! -x "$live" ]; then
        fail "Cannot migrate plugin at $live. Keep it and inspect its target."
      fi
      ;;
    restore)
      exists "$saved" || continue
      temporary_link "$saved" || fail "Unrecognized migration backup: $saved"
      if exists "$live"; then
        fail "Plugin target already exists: $live. Remove the Home Manager configuration first."
      fi
      ;;
  esac
done

for kind in compose buildx; do
  live="$plugins/docker-$kind"
  saved="$backup/docker-$kind"
  case "$action" in
    migrate)
      temporary_link "$live" || continue
      (
        umask 077
        mkdir -p "$backup"
      )
      mv -n "$live" "$saved"
      ! exists "$live" || fail "Could not move $live to $saved"
      ;;
    restore)
      exists "$saved" || continue
      mkdir -p "$plugins"
      mv -n "$saved" "$live"
      ! exists "$saved" || fail "Could not restore $saved to $live"
      ;;
  esac
done
