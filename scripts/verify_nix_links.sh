#!/bin/sh
# Go from install.sh's links to Home Manager's and back in a temporary HOME,
# with the link list of a built system. The real HOME is never touched.
#   sh scripts/verify_nix_links.sh [./result]
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
SYSTEM="$(CDPATH='' cd -- "${1:-./result}" && pwd -P)"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-nix-links.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT HUP INT TERM
FAIL=0
fail() {
  echo "[fail] $1" >&2
  FAIL=1
}

GENERATION="$(nix-store --query --references "$SYSTEM" | grep -e '-activation-' | head -n 1 || true)"
GENERATION="$(nix-store --query --requisites "${GENERATION:-$SYSTEM}" | grep -e '-home-manager-generation$' | head -n 1)"
FILES="$(readlink "$GENERATION/home-files")"
# The check and its arguments, as the activation runs them.
CHECK="$(grep -oE '/nix/store/[^ ]*check-links\.sh .*dotfiles-links\.tsv' "$GENERATION/activate")"
SCRIPT="${CHECK%% *}"
TABLE="${CHECK##* }"
CLONE="$(printf '%s\n' "$CHECK" | awk '{ print $2 }' | tr -d "'")"

HOME="$TEST_ROOT/home"
export HOME
count=0
TAB="$(printf '\t')"
while IFS="$TAB" read -r target source; do
  mkdir -p "$(dirname "$HOME/$target")"
  ln -s "$CLONE/$source" "$HOME/$target"
  count=$((count + 1))
done < "$TABLE"
snapshot() {
  (cd "$HOME" && find . -type l | sort | while IFS= read -r link; do printf '%s -> %s\n' "$link" "$(readlink "$link")"; done)
}
snapshot > "$TEST_ROOT/before"

sh "$SCRIPT" "$CLONE" "$TABLE" || fail "the links of install.sh were refused"

# An app replaced its link with a real file: refuse, and change nothing.
rm "$HOME/.zshrc"
echo mine > "$HOME/.zshrc"
if sh "$SCRIPT" "$CLONE" "$TABLE" 2> /dev/null; then fail "a real file was accepted"; fi
[ "$(cat "$HOME/.zshrc")" = mine ] || fail "a real file was changed"
rm "$HOME/.zshrc"
ln -s /somewhere/else "$HOME/.zshrc"
if sh "$SCRIPT" "$CLONE" "$TABLE" 2> /dev/null; then fail "someone else's link was accepted"; fi
rm "$HOME/.zshrc"
ln -s "$CLONE/.zshrc" "$HOME/.zshrc"

# What Home Manager's linkGeneration does.
(cd "$FILES" && find . \( -type l -o -type f \)) | sed 's#^\./##' | while IFS= read -r name; do
  mkdir -p "$(dirname "$HOME/$name")"
  ln -sfn "$FILES/$name" "$HOME/$name"
done
sh "$SCRIPT" "$CLONE" "$TABLE" || fail "Home Manager's own links were refused"
echo keep > "$HOME/unrelated"
ln -s /somewhere/else "$HOME/unrelated-link"

snapshot > "$TEST_ROOT/linked"
sh "$REPO_ROOT/scripts/restore-dotfile-links.sh" --dry-run > /dev/null
snapshot | cmp -s - "$TEST_ROOT/linked" || fail "a dry run changed links"

sh "$REPO_ROOT/scripts/restore-dotfile-links.sh" > /dev/null
[ "$(cat "$HOME/unrelated")" = keep ] && [ "$(readlink "$HOME/unrelated-link")" = /somewhere/else ] ||
  fail "something else was changed"
rm "$HOME/unrelated-link"
snapshot | diff "$TEST_ROOT/before" - || fail "the restored links differ from the ones install.sh made"

[ "$FAIL" -eq 0 ] && echo "[ok] $count links: adopted, refused when unsafe, and restored to the clone"
exit "$FAIL"
