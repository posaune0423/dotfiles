#---------------------------
# Environment Variables
#---------------------------
# Equivalent to ~/.zshenv settings
# This file is sourced early via conf.d
#---------------------------

#---------------------------
# Language & Locale
#---------------------------
set -gx LC_ALL en_US.UTF-8
set -gx LANG en_US.UTF-8

#---------------------------
# Editor Defaults
#---------------------------
set -gx EDITOR nvim
set -gx VISUAL nvim
set -gx PAGER less

#---------------------------
# XDG Base Directory
#---------------------------
set -gx XDG_CONFIG_HOME $HOME/.config
set -gx XDG_DATA_HOME $HOME/.local/share
set -gx XDG_CACHE_HOME $HOME/.cache

#---------------------------
# Small UX Defaults
#---------------------------
set -gx CLICOLOR 1
set -gx LSCOLORS gxfxcxdxbxegedabagacad

#---------------------------
# Tool Roots
#---------------------------
set -gx GOPATH $HOME/go
set -e PNPM_HOME
set -gx npm_config_store_dir "$HOME/.local/share/pnpm/store"
set -gx npm_config_manage_package_manager_versions false
set -gx PNPM_CONFIG_STORE_DIR "$npm_config_store_dir"
set -gx PNPM_CONFIG_PM_ON_FAIL ignore
set -gx PNPM_CONFIG_RUNTIME_ON_FAIL ignore
set -gx PATH (string match -v "$HOME/Library/pnpm" -- $PATH)

#---------------------------
# Homebrew Settings
#---------------------------
set -gx HOMEBREW_CASK_OPTS --appdir=/Applications
# Prevent accidentally installing version-managed tools via Homebrew
set -gx HOMEBREW_FORBIDDEN_FORMULAE "node python python3 pip npm pnpm yarn claude ruby go openjdk bun deno"

#---------------------------
# Local secrets (API keys)
#---------------------------
# See conf.d/99_local_secrets.fish (gitignored). Copy from
# 99_local_secrets.fish.example if missing.
