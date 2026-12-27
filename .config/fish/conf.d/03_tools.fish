#---------------------------
# Tool Initialization
#---------------------------
# Initialize development tools and environments
#---------------------------

#---------------------------
# Cargo (Rust)
#---------------------------
if test -f $HOME/.cargo/env.fish
    source $HOME/.cargo/env.fish
else if test -d $HOME/.cargo/bin
    fish_add_path --path --prepend $HOME/.cargo/bin
end

#---------------------------
# mise - Interactive Shell Activation
#---------------------------
# Switches Ruby, Node.js, and Python to the version that a project pins.
# Global tools come from Nix (nix/tools.nix).
if status is-interactive
    if type -q mise
        mise activate fish | source
    end
end

#---------------------------
# direnv - Interactive Shell Hook
#---------------------------
# Automatically load/unload .envrc when moving between directories
if status is-interactive
    if type -q direnv
        direnv hook fish | source
    end
end

#---------------------------
# fzf (Fuzzy Finder)
#---------------------------
if status is-interactive
    if type -q fzf
        fzf --fish | source
    end
end
