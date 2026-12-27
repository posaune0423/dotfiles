# Sourced by Bash and Zsh after they define path_prepend.
# Shims run the project version. The guard behind them handles missing shims or
# pins and passes unpinned tools through to Nix.
path_prepend "${DOTFILES_NIX_BIN:-/run/current-system/sw/bin}"
path_prepend "$HOME/.config/mise/guard"
path_prepend "${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims"

# pnpm 11 ignores these settings in the global config.yaml.
export PNPM_CONFIG_PM_ON_FAIL=ignore
export PNPM_CONFIG_RUNTIME_ON_FAIL=ignore
