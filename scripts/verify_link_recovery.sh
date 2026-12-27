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
mkdir -p "$CHECKOUT/scripts" "$CHECKOUT/.vscode" "$WORK/result" "$WORK/bin" "$HOME/Editor/User"
cp "$REPO_ROOT/scripts/restore-dotfile-links.sh" "$CHECKOUT/scripts/"
printf '#!/bin/sh\nprintf "%%s\\n" "$TABLE"\n' > "$WORK/bin/nix-store"
chmod +x "$WORK/bin/nix-store"
printf '.zshrc\t.zshrc\nEditor/User/settings.json\t.vscode/settings.json\nmissing\tmissing-source\nkeep\t.zshrc\n' > "$TABLE"
touch "$CHECKOUT/.zshrc" "$CHECKOUT/.vscode/settings.json"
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
[ "$(readlink "$HOME/Editor/User/settings.json")" = "$CHECKOUT/.vscode/settings.json" ]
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
