#!/bin/sh
# Exercise the fallback installer against disposable files and fake commands.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd -P)"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-install.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT
TEST_ROOT="$(cd "$TEST_ROOT" && pwd -P)"
CHECKOUT="$TEST_ROOT/dotfiles clone"
TEST_HOME="$TEST_ROOT/home"
BIN="$TEST_ROOT/bin"
EDITOR_DIR="$TEST_HOME/Library/Application Support/Code - Insiders/User"
BACKUPS="$TEST_HOME/.dotfiles-backup"

mkdir -p "$CHECKOUT/.config/git/1password" "$CHECKOUT/.vscode" "$TEST_HOME/.config/git" "$EDITOR_DIR" "$BIN"
git init -q --template= "$CHECKOUT"
cp "$REPO_ROOT/install.sh" "$CHECKOUT/"
mkdir -p "$CHECKOUT/.config/pnpm" "$TEST_HOME/.config/pnpm"
for file in rc config.yaml auth.ini; do
  touch "$CHECKOUT/.config/pnpm/$file"
  echo private > "$TEST_HOME/.config/pnpm/$file"
done
touch "$CHECKOUT/.bash_profile" "$CHECKOUT/.gitconfig" "$CHECKOUT/.zshenv" "$CHECKOUT/.config/git/ignore"
touch "$CHECKOUT/.vscode/settings.json" "$CHECKOUT/.vscode/keybindings.json"
printf 'original profile\n' > "$TEST_HOME/.bash_profile"
printf 'private Git settings\n' > "$TEST_HOME/.gitconfig.local"
printf 'private hooks\n' > "$TEST_HOME/.config/git/local"
ln -s "$CHECKOUT/.gitconfig" "$TEST_ROOT/intermediate-gitconfig"
ln -s "$TEST_ROOT/intermediate-gitconfig" "$TEST_HOME/.gitconfig"
ln -s "$TEST_ROOT/nonexistent" "$TEST_HOME/.zshenv"

# A macOS editor directory can be tested even on Linux CI.
printf '#!/bin/sh\necho Darwin\n' > "$BIN/uname"
for tool in git nix curl brew mise bun; do
  cat > "$BIN/$tool" << 'MOCK'
#!/bin/sh
printf '%s\n' "$0" >> "$BOOTSTRAP_LOG"
exit 1
MOCK
done
chmod +x "$BIN/"*

installer() {
  env -i PATH="$BIN:/usr/bin:/bin" HOME="$TEST_HOME" BOOTSTRAP_LOG="$TEST_ROOT/bootstrap.log" \
    sh "$CHECKOUT/install.sh" "$@" < /dev/null
}

require() {
  description="$1"
  shift
  if ! "$@"; then
    printf '[fail] %s\n' "$description" >&2
    exit 1
  fi
}

installer --dry-run --yes --no-update > "$TEST_ROOT/preview"
require "dry run previews the profile backup" grep -qF "mv $TEST_HOME/.bash_profile " "$TEST_ROOT/preview"
require "dry run previews the editor link" grep -qF "$EDITOR_DIR/settings.json" "$TEST_ROOT/preview"
require "dry run creates no backup folder" test ! -e "$BACKUPS"
require "dry run preserves the profile" test "$(cat "$TEST_HOME/.bash_profile")" = "original profile"
require "dry run creates no editor link" test ! -e "$EDITOR_DIR/settings.json"

installer > /dev/null
require "without consent an existing file stays in place" test ! -L "$TEST_HOME/.bash_profile"
require "without consent a dangling link stays in place" test "$(readlink "$TEST_HOME/.zshenv")" = "$TEST_ROOT/nonexistent"

installer --yes > /dev/null
require "the profile is linked into the checkout" test "$(readlink "$TEST_HOME/.bash_profile")" = "$CHECKOUT/.bash_profile"
require "the old profile is in the backup" test "$(cat "$BACKUPS"/*/.bash_profile)" = "original profile"
require "the dangling link is moved to the backup" test "$(readlink "$BACKUPS"/*/.zshenv)" = "$TEST_ROOT/nonexistent"
require "an existing equivalent link is kept" test "$(readlink "$TEST_HOME/.gitconfig")" = "$TEST_ROOT/intermediate-gitconfig"
require "editor settings find the checkout" test "$(readlink "$EDITOR_DIR/settings.json")" = "$CHECKOUT/.vscode/settings.json"
require "absent editor directories are skipped" test ! -e "$TEST_HOME/Library/Application Support/Code"
require "private Git settings stay local" test "$(cat "$TEST_HOME/.gitconfig.local")" = "private Git settings"
require "private Git hooks stay local" test "$(cat "$TEST_HOME/.config/git/local")" = "private hooks"
require "1Password helpers are linked" test "$(readlink "$TEST_HOME/.config/git/1password")" = "$CHECKOUT/.config/git/1password"
require "the 1Password switch stays off" test ! -e "$TEST_HOME/.config/dotfiles-private/1password.gitconfig"
for file in rc config.yaml auth.ini; do
  require "pnpm keeps its private $file" test "$(cat "$TEST_HOME/.config/pnpm/$file")" = private
done

installer --yes > /dev/null
set -- "$BACKUPS"/*
require "a second install creates no more backups" test "$#" -eq 1
require "the fallback never calls network, Nix or package tools" test ! -e "$TEST_ROOT/bootstrap.log"

TEST_HOME="$TEST_ROOT/linked-home"
mkdir "$TEST_HOME"
ln -s "$CHECKOUT/.config" "$TEST_HOME/.config"
printf 'checkout config\n' > "$CHECKOUT/.config/git/ignore"
installer --yes > /dev/null
require "an equivalent directory through a symlinked parent stays a directory" test ! -L "$CHECKOUT/.config/git/1password"
require "an equivalent file through a symlinked parent stays readable" test -f "$TEST_HOME/.config/git/ignore"
require "the checkout file keeps its contents" test "$(cat "$CHECKOUT/.config/git/ignore")" = "checkout config"
require "equivalent targets need no backup" test ! -e "$TEST_HOME/.dotfiles-backup"

printf '[ok] installer previews, backs up and links a checkout without bootstrapping\n'
