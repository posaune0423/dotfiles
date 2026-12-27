#!/bin/sh
set -eu

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

# Match Colima's precedence, including the legacy directory on macOS.
colima_home="$HOME/.colima"
if [ -n "${COLIMA_HOME:-}" ] && [ -d "$COLIMA_HOME" ]; then
  colima_home="$COLIMA_HOME"
elif [ -n "${XDG_CONFIG_HOME:-}" ] && [ ! -e "$colima_home" ] && [ ! -L "$colima_home" ]; then
  colima_home="$XDG_CONFIG_HOME/colima"
fi
profile="$colima_home/default"

case "${1:-}" in
  socket)
    printf '%s\n' "$profile/docker.sock"
    exit 0
    ;;
  init)
    instance="${LIMA_HOME:-$colima_home/_lima}/colima"
    if [ -e "$profile" ] || [ -L "$profile" ] || [ -e "$instance" ] || [ -L "$instance" ]; then
      fail "Existing Colima profile or Lima instance: $profile / $instance"
    fi
    mkdir -p "$colima_home"
    mkdir "$profile"
    set -- start --profile default --runtime docker --vm-type krunkit \
      --cpus 4 --memory 8 --mount-type sshfs --save-config=true \
      --activate=false --ssh-config=false --ssh-agent=false
    ;;
  start)
    [ -f "$profile/colima.yaml" ] || fail "No existing configuration at $profile/colima.yaml. Run colima-local init for a new profile."
    set -- start --profile default --save-config=false --activate=false --ssh-config=false --ssh-agent=false
    ;;
  stop)
    [ -f "$profile/colima.yaml" ] || fail "No existing configuration at $profile/colima.yaml."
    set -- stop --profile default
    ;;
  *) fail "Usage: colima-local {init|start|stop|socket}" ;;
esac

# Colima creates and removes its Docker context on start and stop. Use a
# separate config for those calls so neither can change a user's contexts.
scratch="$(mktemp -d "${TMPDIR:-/tmp}/colima-docker.XXXXXX")"
trap 'rm -rf -- "$scratch"' EXIT
unset DOCKER_CONTEXT DOCKER_HOST
COLIMA_HOME="$colima_home" DOCKER_CONFIG="$scratch" colima "$@"
