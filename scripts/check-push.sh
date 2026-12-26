#!/bin/sh
# Run `just check` before a push. Git sends one line per branch on standard
# input: <local ref> <local commit> <remote ref> <remote commit>.
set -eu

cd "$(git rev-parse --show-toplevel)"
head="$(git rev-parse HEAD)"

commits=0
other=0
while read -r _ commit _ _; do
  case "$commit" in
    *[!0]*) commits=$((commits + 1)) ;;
    *) continue ;; # deletes a remote branch
  esac
  [ "$(git rev-parse "$commit^{commit}")" = "$head" ] || other=1
done
[ "$commits" -gt 0 ] || exit 0

# The checks read the files in this folder.
if [ "$other" -eq 1 ]; then
  echo "Note: the pushed commit is not the one checked out here, so only CI checks it."
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "Note: the checks include changes that are not committed."
fi

# Git tells a hook about this repository through variables. Tests that make
# their own repositories must not see them.
# shellcheck disable=SC2046 # a list of names
unset $(git rev-parse --local-env-vars)
just check
