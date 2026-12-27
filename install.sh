#!/bin/sh
# For a checkout without Home Manager, or for repairing broken links after Nix.
# For a new Mac, follow docs/new-mac.md.
set -eu

DRY_RUN=0
YES=0
NO_BACKUP=0
DOTFILES_DIR="${DOTFILES_DIR:-$(dirname -- "$0")}"
BACKUP_ROOT="${BACKUP_ROOT:-$HOME/.dotfiles-backup}"
BACKUP_DIR=

die() {
  printf '[fail] %s\n' "$*" >&2
  exit 1
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --yes | --force) YES=1 ;;
    --no-update) ;; # Older invocations can keep passing this.
    --no-backup) NO_BACKUP=1 ;;
    --dotfiles-dir)
      [ "$#" -ge 2 ] || die "--dotfiles-dir requires a value"
      DOTFILES_DIR="$2"
      shift
      ;;
    -h | --help)
      cat << 'HELP'
Usage: sh ./install.sh [--dry-run] [--yes] [--dotfiles-dir PATH]

Link settings from an existing checkout. For nix-darwin setup, see docs/new-mac.md.
Preview with --dry-run. Use --yes (or --force) to replace existing targets
without prompting. Backups go to ~/.dotfiles-backup by default.
--no-backup requires --yes to replace existing targets.
HELP
      exit 0
      ;;
    *) die "Unknown option: $1 (use --help)" ;;
  esac
  shift
done

DOTFILES_DIR="$(CDPATH='' cd -- "$DOTFILES_DIR" && pwd -P)" || die "Select an existing dotfiles checkout"
[ -e "$DOTFILES_DIR/.git" ] || die "Run from a dotfiles checkout. See docs/new-mac.md for setup."

run() {
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '[dry-run] %s\n' "$*"
  else
    "$@"
  fi
}

confirm_update() {
  [ "$YES" -eq 0 ] || return 0
  [ -t 0 ] || return 1
  printf 'Replace %s? [y/N] ' "$1" >&2
  IFS= read -r answer || return 1
  case "$answer" in
    y | Y | yes | YES) return 0 ;;
    *) return 1 ;;
  esac
}

backup() {
  backup_target="$1"
  shift
  if [ -z "$BACKUP_DIR" ]; then
    run mkdir -p "$BACKUP_ROOT"
    backup_template="$BACKUP_ROOT/$(date '+%Y%m%d-%H%M%S').XXXXXX"
    if [ "$DRY_RUN" -eq 1 ]; then
      BACKUP_DIR="$backup_template"
    else
      BACKUP_DIR="$(mktemp -d "$backup_template")"
    fi
  fi
  backup_path="$BACKUP_DIR/${backup_target#"$HOME"/}"
  run mkdir -p "$(dirname -- "$backup_path")"
  printf '[backup] %s -> %s\n' "$backup_target" "$backup_path"
  run "$@" "$backup_target" "$backup_path"
}

link_item() {
  source="$1"
  target="$2"

  # Superwhisper settings will be generated in a real run.
  if [ ! -e "$source" ] && ! { [ "$DRY_RUN" -eq 1 ] && [ "${3:-}" = "generated" ]; }; then
    printf '[skip] missing source %s\n' "$source"
    return 0
  fi

  # A link at the target or in a parent can already lead to the source.
  if [ "$target" -ef "$source" ]; then
    printf '[ok] %s\n' "$target"
    return 0
  fi

  if [ -e "$target" ] || [ -L "$target" ]; then
    if ! confirm_update "$target"; then
      printf '[skip] kept %s\n' "$target"
      return 0
    fi
    if [ "$NO_BACKUP" -eq 0 ]; then
      backup "$target" mv
    elif [ "$YES" -eq 1 ]; then
      run rm -rf "$target"
    else
      die "Replacing without a backup requires --yes"
    fi
  fi

  parent="$(dirname -- "$target")"
  [ -d "$parent" ] || run mkdir -p "$parent"
  printf '[link] %s -> %s\n' "$target" "$source"
  run ln -s "$source" "$target"
}

# Root dotfiles
link_item "$DOTFILES_DIR/.bash_profile" "$HOME/.bash_profile"
link_item "$DOTFILES_DIR/.zshenv" "$HOME/.zshenv"
link_item "$DOTFILES_DIR/.zshrc" "$HOME/.zshrc"
link_item "$DOTFILES_DIR/.zprofile" "$HOME/.zprofile"
link_item "$DOTFILES_DIR/.gitconfig" "$HOME/.gitconfig"
link_item "$DOTFILES_DIR/.commit_template" "$HOME/.commit_template"

# App configs
link_item "$DOTFILES_DIR/.config/zsh" "$HOME/.config/zsh"
link_item "$DOTFILES_DIR/.config/sheldon" "$HOME/.config/sheldon"
link_item "$DOTFILES_DIR/.config/nvim" "$HOME/.config/nvim"
link_item "$DOTFILES_DIR/.config/wezterm" "$HOME/.config/wezterm"
link_item "$DOTFILES_DIR/.config/mise" "$HOME/.config/mise"
link_item "$DOTFILES_DIR/.config/pnpm/rc" "$HOME/.config/pnpm/rc"
link_item "$DOTFILES_DIR/.config/pnpm/config.yaml" "$HOME/.config/pnpm/config.yaml"
link_item "$DOTFILES_DIR/.config/macos" "$HOME/.config/macos"
link_item "$DOTFILES_DIR/.config/karabiner" "$HOME/.config/karabiner"
link_item "$DOTFILES_DIR/.config/ghostty" "$HOME/.config/ghostty"
link_item "$DOTFILES_DIR/.config/starship.toml" "$HOME/.config/starship.toml"
# Link only tracked entries: ~/.config/git may also hold machine-local
# hooks and identity includes that must stay outside this repository.
link_item "$DOTFILES_DIR/.config/git/ignore" "$HOME/.config/git/ignore"
link_item "$DOTFILES_DIR/.config/git/1password" "$HOME/.config/git/1password"
link_item "$DOTFILES_DIR/.config/fish" "$HOME/.config/fish"
# Raycast stores its access token in ~/.config/raycast/config.json.
link_item "$DOTFILES_DIR/.config/raycast/script-commands" "$HOME/.config/raycast/script-commands"
# Homebrew stores its trust.json alongside the Brewfile.
link_item "$DOTFILES_DIR/.config/homebrew/Brewfile" "$HOME/.config/homebrew/Brewfile"

SUPERWHISPER_DIR="$HOME/Documents/superwhisper"
SUPERWHISPER_APP="${SUPERWHISPER_APP_CTL:-$DOTFILES_DIR/scripts/superwhisper-app.sh}"

install_superwhisper_modes() {
  # The app cannot list a symlinked modes directory.
  modes="$SUPERWHISPER_DIR/modes"
  modes_script="$DOTFILES_DIR/scripts/superwhisper-modes.sh"
  if [ -d "$modes" ] && [ ! -L "$modes" ] && sh "$modes_script" status > /dev/null 2>&1; then
    return 0
  fi
  if sh "$modes_script" push --check > /dev/null 2>&1; then
    run sh "$modes_script" push || printf '[warn] Superwhisper modes were not copied\n' >&2
    return 0
  fi

  if ! confirm_update "$modes"; then
    printf '[skip] kept %s. Use superwhisper-modes.sh pull to keep app edits.\n' "$modes"
    return 0
  fi
  if [ "$NO_BACKUP" -eq 0 ]; then
    backup "$modes" cp -RP
  elif [ "$YES" -eq 0 ]; then
    printf '[skip] replacing %s without a backup requires --yes\n' "$modes"
    return 0
  fi
  run sh "$modes_script" push --force || printf '[warn] Superwhisper modes were not copied\n' >&2
}

install_superwhisper() {
  [ -d "$SUPERWHISPER_DIR" ] || return 0
  if ! command -v jq > /dev/null 2>&1; then
    printf '[skip] jq is required for Superwhisper settings and modes\n' >&2
    return 0
  fi

  if [ -f "$SUPERWHISPER_APP" ] && sh "$SUPERWHISPER_APP" running; then
    if [ "$DRY_RUN" -eq 1 ]; then
      printf '[dry-run] restart Superwhisper around settings and mode changes\n'
    elif sh "$SUPERWHISPER_APP" quit; then
      trap 'sh "$SUPERWHISPER_APP" launch || echo "[warn] Could not restart Superwhisper" >&2' EXIT
    else
      printf '[skip] Superwhisper did not quit\n' >&2
      return 0
    fi
  fi

  install_superwhisper_modes
  if ! run sh "$DOTFILES_DIR/scripts/superwhisper-settings.sh" build; then
    printf '[skip] kept %s/settings because the rebuild failed\n' "$SUPERWHISPER_DIR" >&2
    return 0
  fi

  if [ "$DRY_RUN" -eq 1 ] || jq -e 'type == "object"' "$DOTFILES_DIR/.config/superwhisper/settings/settings.json" > /dev/null 2>&1; then
    link_item "$DOTFILES_DIR/.config/superwhisper/settings" "$SUPERWHISPER_DIR/settings" generated
  else
    printf '[skip] kept %s/settings because there are no built settings\n' "$SUPERWHISPER_DIR" >&2
  fi
}

if [ "$(uname -s)" = "Darwin" ]; then
  editor_settings="$DOTFILES_DIR/.vscode/settings.json"
  editor_keybindings="$DOTFILES_DIR/.vscode/keybindings.json"
  for editor in 'Code' 'Code - Insiders' 'Cursor' 'VSCodium'; do
    editor_dir="$HOME/Library/Application Support/$editor/User"
    [ -d "$editor_dir" ] || continue
    link_item "$editor_settings" "$editor_dir/settings.json"
    link_item "$editor_keybindings" "$editor_dir/keybindings.json"
  done
fi

install_superwhisper
