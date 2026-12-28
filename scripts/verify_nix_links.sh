#!/bin/sh
# Go from direct checkout links to Home Manager's and back in a temporary HOME,
# with the link list and the link step of a built system. The real HOME is never
# touched.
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

GENERATION="$(nix-store --query --requisites "$SYSTEM" | grep -e '-home-manager-generation$')"
FILES="$(readlink "$GENERATION/home-files")"
# The check and its arguments, as the activation runs them.
CHECK="$(grep -oE '/nix/store/[^ ]*check-links\.sh .*dotfiles-links\.tsv /nix/store/[^ ]*-previous-link-sources\.tsv' "$GENERATION/activate")"
SCRIPT="${CHECK%% *}"
PREVIOUS="${CHECK##* }"
ARGS="${CHECK% *}"
TABLE="${ARGS##* }"
CLONE="${ARGS#* }"
CLONE="${CLONE% *}"
CLONE="${CLONE#\'}"
CLONE="${CLONE%\'}"

# Home Manager's own link step, with the tools the activation gives it.
LINK="$(grep -oE '/nix/store/[a-z0-9]+-link ' "$GENERATION/activate" | head -n 1 | tr -d ' ')"
HM_PATH="$(sed -nE 's/^export PATH="(.*)"$/\1/p' "$GENERATION/activate" | head -n 1)"
link_generation() {
  (PATH="$HM_PATH" && export PATH && find "$FILES" \( -type f -o -type l \) -exec bash "$LINK" "$FILES" {} +) \
    > /dev/null 2>&1
}
[ -x "$LINK" ] && [ -n "$HM_PATH" ] || {
  echo "[fail] cannot find the link step in $GENERATION/activate" >&2
  exit 1
}

HOME="$TEST_ROOT/home"
export HOME
restore() {
  sh "$REPO_ROOT/scripts/restore-dotfile-links.sh" "$@" "$SYSTEM" > "$TEST_ROOT/out" 2>&1
}
expect_link() {
  [ "$(readlink "$HOME/$1")" = "$2" ] || fail "$3: $1 links to $(readlink "$HOME/$1" || echo nothing)"
}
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

sh "$SCRIPT" "$CLONE" "$TABLE" "$PREVIOUS" || fail "the direct checkout links were refused"

# An app replaced its link with a real file: refuse, and change nothing.
rm "$HOME/.zshrc"
echo mine > "$HOME/.zshrc"
if sh "$SCRIPT" "$CLONE" "$TABLE" "$PREVIOUS" 2> /dev/null; then fail "a real file was accepted"; fi
[ "$(cat "$HOME/.zshrc")" = mine ] || fail "a real file was changed"
rm "$HOME/.zshrc"
ln -s /somewhere/else "$HOME/.zshrc"
if sh "$SCRIPT" "$CLONE" "$TABLE" "$PREVIOUS" 2> /dev/null; then fail "someone else's link was accepted"; fi
rm "$HOME/.zshrc"
ln -s "$CLONE/.zshrc" "$HOME/.zshrc"

# The old Bash login profile also needs to be moved away by the owner.
rm "$HOME/.bash_profile"
echo legacy > "$HOME/.bash_profile"
if sh "$SCRIPT" "$CLONE" "$TABLE" "$PREVIOUS" 2> /dev/null; then fail "a legacy Bash profile was accepted"; fi
[ ! -L "$HOME/.bash_profile" ] && [ "$(cat "$HOME/.bash_profile")" = legacy ] || fail "the legacy Bash profile was changed"
mv "$HOME/.bash_profile" "$TEST_ROOT/bash_profile.before-dotfiles"
sh "$SCRIPT" "$CLONE" "$TABLE" "$PREVIOUS" || fail "the link check rejected the backed-up Bash profile"
ln -s "$CLONE/.bash_profile" "$HOME/.bash_profile"

# A switch that stops half way leaves every link in one of the two forms.
chmod a-w "$HOME/.config"
if link_generation; then fail "the link step ignored a folder it cannot write"; fi
chmod u+w "$HOME/.config"
snapshot | grep -vcE " -> ($CLONE/|/nix/store/.*-home-manager-files/)" > "$TEST_ROOT/other" || true
[ "$(cat "$TEST_ROOT/other")" -eq 0 ] && [ "$(snapshot | grep -c .)" -ge "$count" ] ||
  fail "a failed link step lost links"

CURSOR="$(cut -f 1 "$TABLE" | grep '/Cursor/User/settings\.json$')"
ln -sfn "$CLONE/.vscode/settings.json" "$HOME/$CURSOR"
sh "$SCRIPT" "$CLONE" "$TABLE" "$PREVIOUS" || fail "the previous Cursor checkout link was refused"
link_generation || fail "the link step failed"
expect_link "$CURSOR" "$FILES/$CURSOR" "after adopting the previous Cursor link"
sh "$SCRIPT" "$CLONE" "$TABLE" "$PREVIOUS" || fail "Home Manager's own links were refused"
expect_link .zshenv "$FILES/.zshenv" "after linking"
expect_link .bash_profile "$FILES/.bash_profile" "after linking"
echo keep > "$HOME/unrelated"
ln -s /somewhere/else "$HOME/unrelated-link"

snapshot > "$TEST_ROOT/linked"
restore --dry-run || fail "a dry run failed"
snapshot | cmp -s - "$TEST_ROOT/linked" || fail "a dry run changed links"

# A folder that cannot be written: an error, no lost link, and a second run
# completes the work.
chmod a-w "$HOME/.config"
if restore; then fail "an incomplete restore was reported as complete"; fi
chmod u+w "$HOME/.config"
restore || fail "the second run failed"
[ "$(cat "$HOME/unrelated")" = keep ] && [ "$(readlink "$HOME/unrelated-link")" = /somewhere/else ] ||
  fail "something else was changed"
rm "$HOME/unrelated-link"
snapshot | diff "$TEST_ROOT/before" - || fail "the restored links differ from the original direct links"

# Only links that nobody would think of first are left in the store.
for name in .config/starship.toml "$CURSOR"; do
  ln -sfn "$FILES/$name" "$HOME/$name"
done
restore || fail "the last few links could not be restored"
snapshot | diff "$TEST_ROOT/before" - || fail "links were left in the store"

# One link into a generation that is gone: kept and reported, the others work.
GONE=/nix/store/00000000000000000000000000000000-home-manager-files
link_generation
ln -sfn "$GONE/.zshrc" "$HOME/.zshrc"
if restore; then fail "a broken link was reported as success"; fi
grep -q '^\[warn\] .zshrc: kept' "$TEST_ROOT/out" || fail "the broken link was not named"
expect_link .zshrc "$GONE/.zshrc" "after a restore with one broken link"
expect_link .zshenv "$CLONE/.zshenv" "after a restore with one broken link"

# The whole generation is gone.
cut -f 1 "$TABLE" | while IFS= read -r name; do ln -sfn "$GONE/$name" "$HOME/$name"; done
snapshot > "$TEST_ROOT/gone"
if restore; then fail "a missing generation was reported as success"; fi
snapshot | cmp -s - "$TEST_ROOT/gone" || fail "links into a missing generation were changed"

[ "$FAIL" -eq 0 ] && echo "[ok] $count links: adopted, refused when unsafe, and restored to the clone, also after failures"
exit "$FAIL"
