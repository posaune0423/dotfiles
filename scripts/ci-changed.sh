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
needs shortcuts true '^(scripts/macos-app-shortcuts|\.config/macos/app-shortcuts\.toml|\.github/workflows/ci\.yml)'

if [ -z "$base" ]; then
  echo "packages=false"
  echo "linux=false"
  exit 0
fi

# packages <job> <system>: needed when a tool or app of that system changed.
# When the base cannot be evaluated, every package counts as changed, and the
# job gets no base.
packages() {
  job="$1"
  set -- --argstr checkout "$PWD" --argstr head "$head" --argstr system "$2"
  against="$base"
  if ! changed="$(nix eval --impure --json --file nix/changed.nix "$@" --argstr base "$base" names)"; then
    echo "The base cannot be evaluated, so every package counts as changed." >&2
    against=
    changed="$(nix eval --impure --json --file nix/changed.nix "$@" names)"
  fi
  printf '%s\n' "$changed" | jq -r --arg job "$job" '$job + ": " + .[]' >&2
  if [ "$changed" = '[]' ]; then
    echo "$job=false"
  else
    echo "$job=true"
    echo "$job-base=$against"
  fi
}
packages packages aarch64-darwin
# The two Linux systems have the same tools, so one stands for both.
packages linux x86_64-linux
