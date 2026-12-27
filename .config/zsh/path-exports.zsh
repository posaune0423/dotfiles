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

# --- Nix tools and mise project versions ---
[[ -r "$HOME/.config/mise/path.sh" ]] && source "$HOME/.config/mise/path.sh"

# --- Node / JS ---

# --- Bun ---
path_append "$HOME/.cache/.bun/bin"

# --- LM Studio CLI (lms) ---
path_append "$HOME/.cache/lm-studio/bin"

# --- Go (GOPATH/bin for go install) ---
path_append "$GOPATH/bin"

# --- Solana ---
path_prepend "$HOME/.local/share/solana/install/active_release/bin"
