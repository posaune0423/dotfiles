#---------------------------
# PATH construction (shared)
#---------------------------
# Sourced from ~/.zshenv after path_prepend/path_append are defined.
# Keeps login vs interactive duplication out of .zprofile / .zshrc.

# --- OS package managers (bootstrap) ---
path_prepend "/opt/homebrew/bin"
path_prepend "/opt/homebrew/sbin"
path_prepend "/usr/local/bin"
path_prepend "$HOME/bin"

# --- User-local CLI installs (pip/pipx --user, etc.) ---
path_prepend "$HOME/.local/bin"

# --- Nix (every global tool; nix/tools.nix) ---
path_prepend "${DOTFILES_NIX_BIN:-/run/current-system/sw/bin}"

# --- mise shims (work repositories that pin tools) ---
# First on purpose: a shim runs the version the current project pins, and
# passes through to the Nix tool behind it when the project pins nothing.
path_prepend "${MISE_DATA_DIR:-$HOME/.local/share/mise}/shims"

# --- Node / JS ---

# --- Bun ---
path_append "$HOME/.cache/.bun/bin"

# --- LM Studio CLI (lms) ---
path_append "$HOME/.cache/lm-studio/bin"

# --- Go (GOPATH/bin for go install) ---
path_append "$GOPATH/bin"

# --- Solana ---
path_prepend "$HOME/.local/share/solana/install/active_release/bin"

# --- Obsidian (CLI shim on macOS) ---
path_append "/Applications/Obsidian.app/Contents/MacOS"
