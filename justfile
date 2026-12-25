# Repository task runner. Run `just` to list recipes.

set shell := ["sh", "-eu", "-c"]

# List recipes
[private]
default:
    @just --list --unsorted

# Run dotfiles installer
install:
    ./install.sh

# Update Homebrew (formulae + casks) and Mac App Store apps
update:
    ./scripts/update.sh

# Build this Mac's configuration without activating it, then list what changes
nix-build:
    nix build --impure --max-jobs 2 --cores 2 --out-link result '.#darwinConfigurations.default.system'
    @if [ -e /run/current-system ]; then nix store diff-closures /run/current-system ./result; fi

# Activate the last `just nix-build` result (asks for the sudo password)
nix-switch:
    @test -x ./result/activate || { echo "run just nix-build first" >&2; exit 1; }
    sudo nix-env -p /nix/var/nix/profiles/system --set "$(readlink -f ./result)"
    sudo ./result/activate

# Return to the previous generation (asks for the sudo password)
nix-rollback:
    sudo nix-env -p /nix/var/nix/profiles/system --rollback
    sudo /nix/var/nix/profiles/system/activate

# Move nixpkgs, nix-darwin, and home-manager to their newest revisions
nix-update:
    nix flake update

# Move one tool from nix/packages (list | <tool> [--now] [--version <version>])
[positional-arguments]
nix-bump *args="list":
    @bun --no-env-file --no-install scripts/nix-bump.ts "$@"

# List files outside this repository that still name a mise path
[positional-arguments]
mise-paths *args:
    @sh scripts/find-mise-paths.sh "$@"

# Check, pin, or bump Homebrew formulae held by Brewfile.lock (check | pin | bump <formula>)
brew-lock *args="check":
    ./scripts/brew-lock.sh {{ args }}

# Provision Blender Lab MCP or migrate and verify user-level MCP registrations
[positional-arguments]
blender-mcp *args="setup":
    @bun install --frozen-lockfile --ignore-scripts --silent
    @BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 bun --no-env-file --no-install scripts/blender-mcp.ts "$@"

# Validate, show, or apply app-switching shortcuts
[positional-arguments]
macos-app-shortcuts *args="status":
    bun --no-env-file --no-install scripts/macos-app-shortcuts.ts "$@"

# Verify app-shortcut plists and CLI behavior (macOS)
test-macos-app-shortcuts: (macos-app-shortcuts "validate")
    bun --no-env-file --no-install test scripts/macos-app-shortcuts.test.ts

# Check formatting (sh/zsh/fish/lua/toml/json)
format:
    ./scripts/format.sh --check

# Apply formatting (sh/zsh/fish/lua/toml/json)
format-fix:
    ./scripts/format.sh

# Run format checks + shellcheck
lint: format
    @echo "Running shellcheck..."
    @shellcheck -S error -s sh install.sh
    @shellcheck -S error -s bash .zshenv .zprofile .zshrc
    @echo "Done."

# Apply format fixes then run lint
lint-fix: format-fix lint
