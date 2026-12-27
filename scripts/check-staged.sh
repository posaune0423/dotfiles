#!/bin/sh
# Run `just lint` on the staged version of the staged files, before a commit.
# It works on a copy, so the files and the index stay as they are.
set -eu

cd "$(git rev-parse --show-toplevel)"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-staged.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM

git diff --cached --name-only -z --no-renames --diff-filter=d > "$WORK_DIR/files"
[ -s "$WORK_DIR/files" ] || exit 0

# The staged files, and what `just lint` itself needs.
git checkout-index -f -z --stdin --prefix="$WORK_DIR/copy/" < "$WORK_DIR/files"
git ls-files -z -- justfile stylua.toml .bash_profile .config/mise/path.sh .zshenv .zprofile .zshrc \
  scripts/restore-dotfile-links.sh nix/modules/home/check-links.sh scripts/format.sh scripts/format |
  git checkout-index -f -z --stdin --prefix="$WORK_DIR/copy/"

# From here on git means the copy. Git tells a hook about the real repository
# through these variables.
# shellcheck disable=SC2046 # a list of names
unset $(git rev-parse --local-env-vars)
cd "$WORK_DIR/copy"
git init --quiet --template=
# The formatters look only at files that git knows.
git --literal-pathspecs add --force --pathspec-from-file="$WORK_DIR/files" --pathspec-file-nul

if ! just lint > "$WORK_DIR/log" 2>&1; then
  grep -vE '^\[[a-z]+\] (start|summary)|^(format checks|Running|Done|\./scripts|error: )' "$WORK_DIR/log" >&2 || cat "$WORK_DIR/log" >&2
  exit 1
fi
