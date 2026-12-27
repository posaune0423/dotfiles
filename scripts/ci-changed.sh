#!/bin/sh
# Decide which Mac jobs of ci.yml are needed. Prints `<job>=true` or `<job>=false`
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
needs app_updates false '^(scripts/(app-|verify_app_apply|nix-bump)|nix/(apps\.nix|packages/(apps|signed-by|default)|modules/.*app-updates)|flake\.lock|\.github/workflows/app-updates\.yml)'
# Started by hand on main, it looks for dead links.
by_hand=false
[ "${GITHUB_EVENT_NAME:-}" != workflow_dispatch ] || by_hand=true
needs seeds "$by_hand" '^(flake\.lock|scripts/((verify_)?seed[-_]apps\.sh|seed-rename\.c)|nix/packages/(seeds\.json|(seeds|seed|dotfiles-seed|apps|signed-by)\.nix))'

if [ -z "$base" ]; then
  echo "packages=false"
  exit 0
fi
names() {
  nix eval --impure --json --file nix/changed.nix --argstr checkout "$PWD" --argstr head "$head" "$@" names
}
if ! changed="$(names --argstr base "$base")"; then
  echo "The base cannot be evaluated, so every package counts as changed." >&2
  base=
  changed="$(names)"
fi
printf '%s\n' "$changed" | jq -r '.[]' >&2
if [ "$changed" = '[]' ]; then
  echo "packages=false"
else
  echo "packages=true"
  echo "base=$base"
fi
