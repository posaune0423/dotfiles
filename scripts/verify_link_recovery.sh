#!/bin/sh
# Recover known broken links using a build's table without a real Nix store or HOME.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-link-recovery.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT HUP INT TERM
WORK="$(CDPATH='' cd -- "$WORK" && pwd -P)"
CHECKOUT="$WORK/checkout with spaces"
HOME="$WORK/home"
TABLE="$WORK/build-dotfiles-links.tsv"
PATH="$WORK/bin:$PATH"
export HOME TABLE PATH
mkdir -p "$CHECKOUT/scripts" "$CHECKOUT/.config/cursor" "$WORK/result" "$WORK/bin" "$HOME/Editor/User"
cp "$REPO_ROOT/scripts/restore-dotfile-links.sh" "$CHECKOUT/scripts/"
printf '#!/bin/sh\nprintf "%%s\\n" "$TABLE" "${HOME_FILES:-}"\n' > "$WORK/bin/nix-store"
chmod +x "$WORK/bin/nix-store"
printf '.zshrc\t.zshrc\nEditor/User/settings.json\t.config/cursor/settings.json\nmissing\tmissing-source\nkeep\t.zshrc\n' > "$TABLE"
touch "$CHECKOUT/.zshrc" "$CHECKOUT/.config/cursor/settings.json"
old=/nix/store/00000000000000000000000000000000-home-manager-files
for name in .zshrc Editor/User/settings.json missing; do ln -s "$old/$name" "$HOME/$name"; done
printf 'keep me\n' > "$HOME/keep"
ln -s /other/broken "$HOME/unrelated"

restore() {
  sh "$CHECKOUT/scripts/restore-dotfile-links.sh" "$@" "$WORK/result" > "$WORK/out" 2>&1
}

if restore; then
  echo "[fail] accepted broken links without --repair-broken"; exit 1
fi
[ "$(readlink "$HOME/.zshrc")" = "$old/.zshrc" ]
if restore --dry-run --repair-broken; then
  echo "[fail] accepted missing source"; exit 1
fi
grep -Fq "would back up the broken link" "$WORK/out"
[ ! -e "$HOME/.dotfiles-backup" ]
[ "$(readlink "$HOME/.zshrc")" = "$old/.zshrc" ]

if restore --repair-broken; then
  echo "[fail] accepted missing source"; exit 1
fi
grep -Fq "[warn] missing: kept" "$WORK/out"
[ "$(readlink "$HOME/.zshrc")" = "$CHECKOUT/.zshrc" ]
[ "$(readlink "$HOME/Editor/User/settings.json")" = "$CHECKOUT/.config/cursor/settings.json" ]
[ "$(readlink "$HOME"/.dotfiles-backup/links.*/.zshrc)" = "$old/.zshrc" ]
[ "$(readlink "$HOME"/.dotfiles-backup/links.*/Editor/User/settings.json)" = "$old/Editor/User/settings.json" ]
[ "$(readlink "$HOME/missing")" = "$old/missing" ]
[ "$(cat "$HOME/keep")" = "keep me" ]
[ "$(readlink "$HOME/unrelated")" = /other/broken ]

touch "$CHECKOUT/missing-source"
restore --repair-broken
set -- "$HOME"/.dotfiles-backup/links.*
[ "$#" -eq 2 ]
restore --repair-broken
set -- "$HOME"/.dotfiles-backup/links.*
[ "$#" -eq 2 ]
[ "$(readlink "$HOME/missing")" = "$CHECKOUT/missing-source" ]
echo "[ok] recovery previews, backs up, and restores only declared Home Manager links"

CHECK_LINKS="$REPO_ROOT/nix/modules/home/check-links.sh"
CURSOR_SETTINGS=Editor/User/settings.json
printf '%s\t%s\n' "$CURSOR_SETTINGS" ".config/cursor/settings.json" > "$WORK/current"
printf '%s\t%s\n' "$CURSOR_SETTINGS" ".vscode/settings.json" > "$WORK/previous"
ln -sfn "$CHECKOUT/.vscode/settings.json" "$HOME/$CURSOR_SETTINGS"
sh "$CHECK_LINKS" "$CHECKOUT" "$WORK/current" "$WORK/previous"
[ "$(readlink "$HOME/$CURSOR_SETTINGS")" = "$CHECKOUT/.vscode/settings.json" ]
ln -sfn "$CHECKOUT/.vscode/keybindings.json" "$HOME/$CURSOR_SETTINGS"
if sh "$CHECK_LINKS" "$CHECKOUT" "$WORK/current" "$WORK/previous" > "$WORK/out" 2>&1; then
  echo "[fail] accepted an undeclared previous target"; exit 1
fi
[ "$(readlink "$HOME/$CURSOR_SETTINGS")" = "$CHECKOUT/.vscode/keybindings.json" ]
echo "[ok] link preflight accepts only the declared previous source"

for suffix in '
' '
unrelated.json'; do
  malformed="$CHECKOUT/.vscode/settings.json$suffix"
  ln -sfn "$malformed" "$HOME/$CURSOR_SETTINGS"
  if sh "$CHECK_LINKS" "$CHECKOUT" "$WORK/current" "$WORK/previous" > "$WORK/out" 2>&1; then
    echo "[fail] accepted a previous checkout link with a newline"
    exit 1
  fi
done
echo "[ok] newline in a previous checkout link is refused"

BRIDGE="$REPO_ROOT/scripts/prepare-cursor-links.ts"
for name in settings.json keybindings.json; do
  printf '%s\n' "$name" > "$CHECKOUT/.config/cursor/$name"
  ln -s "$CHECKOUT/.vscode/$name" "$WORK/result/$name"
  [ ! -e "$WORK/result/$name" ]
done
bridge() {
  (cd "$CHECKOUT" && bun --no-env-file --no-install "$BRIDGE" "$@")
}
bridge --dry-run
[ ! -e "$CHECKOUT/.vscode" ]
bridge
bridge
for name in settings.json keybindings.json; do
  [ "$(readlink "$CHECKOUT/.vscode/$name")" = "../.config/cursor/$name" ]
  [ "$(cat "$WORK/result/$name")" = "$name" ]
done
echo "[ok] migrating the checkout restores both legacy Cursor sources; rerun leaves the aliases intact"

# The rollback app calls the helper before changing the profile. Its fixture
# has a current generation and the older link list with checkout-relative paths.
rm "$CHECKOUT/.vscode/settings.json" "$CHECKOUT/.vscode/keybindings.json"
rmdir "$CHECKOUT/.vscode"
PROFILE="$WORK/home-manager"
export PROFILE
mkdir "$WORK/new" "$WORK/newest"
ln -s "$WORK/result" "$PROFILE-1-link"
ln -s "$WORK/new" "$PROFILE-2-link"
ln -s "$WORK/newest" "$PROFILE-3-link"
ln -s "${PROFILE##*/}-2-link" "$PROFILE"
cat > "$WORK/bin/nix-env" << 'EOF'
#!/bin/sh
set -eu
test "$1" = -p && test "$2" = "$PROFILE"
current="$(readlink "$PROFILE")"
case "$3" in
  --list-generations)
    for number in 1 2 3; do
      active=
      if [ "$current" = "${PROFILE##*/}-$number-link" ]; then active='   (current)'; fi
      printf '   %s   2026-01-0%s 01:00:00%s\n' "$number" "$number" "$active"
    done
    ;;
  --rollback | --switch-generation)
    if [ "$3" = --rollback ]; then
      number="${current%-link}"
      number="${number##*-}"
      number="$((number - 1))"
    else
      number="$4"
    fi
    ln -sfn "${PROFILE##*/}-$number-link" "$PROFILE"
    ;;
esac
EOF
chmod +x "$WORK/bin/nix-env"
TABLE="$WORK/old-dotfiles-links.tsv"
printf '.config/Cursor/User/%s\t.vscode/%s\n' settings.json settings.json keybindings.json keybindings.json > "$TABLE"
HOME_FILES="$WORK/old-home-manager-files"
export HOME_FILES
mkdir -p "$HOME_FILES/.config/Cursor/User"
for name in settings.json keybindings.json; do
  ln -s "$CHECKOUT/.vscode/$name" "$HOME_FILES/.config/Cursor/User/$name"
done

CURSOR_DIR="$HOME/.config/Cursor/User"
export CURSOR_DIR CHECKOUT
mkdir -p "$CURSOR_DIR"
cat > "$WORK/result/activate" << 'EOF'
#!/bin/sh
# The previous generation checks the literal home link before activation.
set -eu
for name in settings.json keybindings.json; do
  link="$CURSOR_DIR/$name"
  if [ -L "$link" ] && [ "$(readlink "$link")" != "$CHECKOUT/.vscode/$name" ]; then
    exit 65
  fi
  if [ -f "$CHECKOUT/.vscode/$name" ]; then
    test "$(cat "$CHECKOUT/.vscode/$name")" = "$name"
  fi
done
printf '%s\n' legacy > "$PROFILE.activated"
EOF
printf '#!/bin/sh\nprintf "%%s\\n" new > "$PROFILE.activated"\n' > "$WORK/new/activate"
chmod +x "$WORK/result/activate" "$WORK/new/activate"
rollback() {
  bridge --rollback "$PROFILE" home
}
select_generation() {
  ln -sfn "${PROFILE##*/}-$1-link" "$PROFILE"
}

OTHER_CHECKOUT="$WORK/other worktree"
mkdir -p "$OTHER_CHECKOUT/.config"
cp -R "$CHECKOUT/.config/cursor" "$OTHER_CHECKOUT/.config/"
if (cd "$OTHER_CHECKOUT" && bun --no-env-file --no-install "$BRIDGE" --rollback "$PROFILE" home) > "$WORK/out" 2>&1; then
  echo "[fail] rollback accepted a worktree other than the one in the previous generation"
  exit 1
fi
grep -Fq "Run just rollback from the checkout at $CHECKOUT" "$WORK/out"
[ ! -e "$OTHER_CHECKOUT/.vscode" ]
[ ! -e "$CHECKOUT/.vscode" ]

ln -s "$CHECKOUT/.config/cursor/settings.json" "$CURSOR_DIR/settings.json"
if rollback > "$WORK/out" 2>&1; then
  echo "[fail] rollback accepted a direct link the old activation would reject"
  exit 1
fi
[ "$(readlink "$PROFILE")" = "${PROFILE##*/}-2-link" ] || {
  echo "[fail] profile moved before the old activation refused the recovered Cursor link"
  exit 1
}
grep -Fq "Run just build and just apply" "$WORK/out"
[ ! -e "$CHECKOUT/.vscode" ]
[ ! -e "$PROFILE.activated" ]
[ "$(readlink "$CURSOR_DIR/settings.json")" = "$CHECKOUT/.config/cursor/settings.json" ]
rm "$CURSOR_DIR/settings.json"
echo "[ok] rollback refuses a recovered direct Cursor link before changing the profile"

ln -s "$WORK/unrelated" "$CURSOR_DIR/settings.json"
if rollback > "$WORK/out" 2>&1; then
  echo "[fail] rollback accepted a foreign home link"
  exit 1
fi
[ "$(readlink "$CURSOR_DIR/settings.json")" = "$WORK/unrelated" ]
[ "$(readlink "$PROFILE")" = "${PROFILE##*/}-2-link" ]
rm "$CURSOR_DIR/settings.json"

rollback
[ "$(cat "$PROFILE.activated")" = legacy ]
[ "$(readlink "$PROFILE")" = "${PROFILE##*/}-1-link" ]
for name in settings.json keybindings.json; do
  [ "$(cat "$WORK/result/$name")" = "$name" ]
done

# If any legacy path conflicts, neither path may be changed.
select_generation 2
rm "$CHECKOUT/.vscode/settings.json" "$CHECKOUT/.vscode/keybindings.json"
printf 'keep me\n' > "$CHECKOUT/.vscode/keybindings.json"
if rollback > "$WORK/out" 2>&1; then
  echo "[fail] accepted a file at a legacy Cursor path"
  exit 1
fi
[ "$(cat "$CHECKOUT/.vscode/keybindings.json")" = "keep me" ]
[ ! -L "$CHECKOUT/.vscode/settings.json" ]
rm "$CHECKOUT/.vscode/keybindings.json"
ln -s "$WORK/unrelated" "$CHECKOUT/.vscode/keybindings.json"
if rollback > "$WORK/out" 2>&1; then
  echo "[fail] accepted an unrelated symlink at a legacy Cursor path"
  exit 1
fi
[ "$(readlink "$CHECKOUT/.vscode/keybindings.json")" = "$WORK/unrelated" ]
[ ! -L "$CHECKOUT/.vscode/settings.json" ]
rm "$CHECKOUT/.vscode/keybindings.json"
rmdir "$CHECKOUT/.vscode"
echo "[ok] rollback prepares legacy sources before activation and preserves conflicts"

# Simulate a concurrent rollback from 3 to 2 while this invocation inspects 2.
rm "$PROFILE.activated"
select_generation 3
printf '#!/bin/sh\n' > "$WORK/bin/nix-store"
rollback
[ "$(readlink "$PROFILE")" = "${PROFILE##*/}-2-link" ]
[ "$(cat "$PROFILE.activated")" = new ]
[ ! -e "$CHECKOUT/.vscode" ]
rm "$PROFILE.activated"
select_generation 3
cat > "$WORK/bin/nix-store" << 'EOF'
#!/bin/sh
ln -sfn "${PROFILE##*/}-2-link" "$PROFILE"
EOF
if rollback > "$WORK/out" 2>&1; then
  echo "[fail] rollback activated a different generation than the one it checked"
  exit 1
fi
grep -Fq "profile changed" "$WORK/out"
[ "$(readlink "$PROFILE")" = "${PROFILE##*/}-2-link" ]
[ ! -e "$PROFILE.activated" ]
[ ! -e "$CHECKOUT/.vscode" ]
echo "[ok] rollback stops when the profile changes during preparation"
