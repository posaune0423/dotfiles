#!/bin/sh
# The Nix gcloud brings its own Python, so zsh must drop interpreter paths
# inherited from launchctl or a parent shell.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-cloudsdk.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT HUP INT TERM
ln -s "$REPO_ROOT/.zshenv" "$TEST_ROOT/.zshenv"

# shellcheck disable=SC2016 # the variables must expand inside zsh, not here
actual="$(CLOUDSDK_PYTHON=/old/python3 CLOUDSDK_GSUTIL_PYTHON=/old/python3 \
  HOME="$TEST_ROOT" ZDOTDIR="$TEST_ROOT" PATH="/usr/bin:/bin" \
  /bin/zsh -c 'print -r -- "${CLOUDSDK_PYTHON-unset}|${CLOUDSDK_GSUTIL_PYTHON-unset}"' 2> /dev/null)"

if [ "$actual" != "unset|unset" ]; then
  echo "[fail] expected unset|unset, got $actual" >&2
  exit 1
fi
echo "[ok] inherited Cloud SDK interpreters are dropped"
