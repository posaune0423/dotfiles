#!/bin/sh
# Decide which Mac and Linux jobs of ci.yml are needed. Prints `<job>=true` or `<job>=false`
# for each of them, for $GITHUB_OUTPUT.
#   sh scripts/ci-changed.sh <base commit>   what changed since then
#   sh scripts/ci-changed.sh --main          on main, where system.yml builds everything
# When something cannot be compared, the answer is always "build it".
set -eu

cd "$(dirname -- "$0")/.."
if [ "$1" = --main ]; then
  base=
  files=
else
  base="$(git rev-parse --verify "$1^{commit}")"
  head="$(git rev-parse HEAD)"
  files="$(git diff --name-only "$base" "$head")"
fi

# needs <job> <on main> <pattern>: elsewhere the job runs when the path of a
# changed file matches.
needs() {
  if [ -z "$base" ]; then
    echo "$1=$2"
  elif printf '%s\n' "$files" | grep -qE "$3"; then
    echo "$1=true"
  else
    echo "$1=false"
  fi
}
needs shortcuts true '^(scripts/(macos-app-shortcuts|open-login-app\.sh|verify_login_apps\.sh)|nix/(login-apps\.nix|modules/home/darwin/login-apps\.nix)|\.config/macos/app-shortcuts\.toml|\.github/workflows/ci\.yml)'
needs resource_controls true '^(scripts/(mac-resource-controls\.test\.ts|chrome-memory-saver\.ts|macos-generated\.ts|macos-private-access\.ts|ci-changed\.sh)|nix/(modules/darwin/|flake/(checks|hosts)\.nix)|flake\.lock|\.github/(workflows/ci\.yml|actions/install-nix/))'
needs app_updates false '^(scripts/(app-|verify_app_apply|nix-bump)|nix/(apps\.nix|packages/(apps|signed-by|default)|modules/.*app-updates)|flake\.lock|\.github/workflows/app-updates\.yml)'
needs colima false '^(flake\.(nix|lock)|nix/(tools\.nix|flake/(checks|pkgs)\.nix|modules/home/darwin/colima\.nix)|scripts/(ci-changed\.sh|colima-(local|plugin-links)\.sh)|\.github/workflows/ci\.yml)$'
# Started by hand on main, it looks for dead links.
by_hand=false
[ "${GITHUB_EVENT_NAME:-}" != workflow_dispatch ] || by_hand=true
needs seeds "$by_hand" '^(flake\.lock|scripts/((verify_)?seed[-_]apps\.sh|seed-rename\.c)|nix/packages/(seeds\.json|(seeds|seed|dotfiles-seed|apps|signed-by)\.nix))'

if [ -z "$base" ]; then
  echo "packages=false"
  echo "linux=false"
  exit 0
fi

# packages <job> <system>...: needed when a tool or app of one of the systems
# changed. When the base cannot be evaluated, every package counts as changed,
# and the job gets no base.
packages() {
  job="$1"
  shift
  needed=false
  against="$base"
  for system in "$@"; do
    set -- --argstr checkout "$PWD" --argstr head "$head" --argstr system "$system"
    if ! changed="$(nix eval --impure --json --file nix/changed.nix "$@" --argstr base "$base" names)"; then
      echo "The base cannot be evaluated, so every package counts as changed." >&2
      against=
      changed="$(nix eval --impure --json --file nix/changed.nix "$@" names)"
    fi
    printf '%s\n' "$changed" | jq -r --arg system "$system" '$system + ": " + .[]' >&2
    [ "$changed" = '[]' ] || needed=true
  done
  echo "$job=$needed"
  if $needed; then echo "$job-base=$against"; fi
}
packages packages aarch64-darwin
# A download can change for one processor only.
packages linux x86_64-linux aarch64-linux
