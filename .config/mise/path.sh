# Sourced by Bash and Zsh after they define path_prepend.
# Shims run the project version. The guard behind them handles missing shims or
# pins and passes unpinned tools through to Nix.
if [ -n "${DOTFILES_NIX_BIN:-}" ] || [ -d /run/current-system/sw/bin ]; then
  path_prepend "${DOTFILES_NIX_BIN:-/run/current-system/sw/bin}"
elif [ -d "$HOME/.nix-profile/bin" ]; then
  case "${OSTYPE:-}" in
    linux*)
      # The user profile holds the tools and their locale data.
      if [ -d /nix/var/nix/profiles/default/bin ]; then
        case ":${PATH:-}:" in
          *:/nix/var/nix/profiles/default/bin:*) ;;
          *) export PATH="${PATH:+$PATH:}/nix/var/nix/profiles/default/bin" ;;
        esac
      fi
      path_prepend "$HOME/.nix-profile/bin"
      export LOCALE_ARCHIVE="$HOME/.nix-profile/lib/locale/locale-archive"
      export LANG="${LANG:-en_US.UTF-8}"
      ;;
  esac
fi
path_prepend "$HOME/.config/mise/guard"
path_prepend "${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims"

# pnpm 11 ignores these settings in the global config.yaml.
export PNPM_CONFIG_PM_ON_FAIL=ignore
export PNPM_CONFIG_RUNTIME_ON_FAIL=ignore
