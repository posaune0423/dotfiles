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
    nix run '.#build'

# Check the tools, app signatures, shells, links, and app copy step of the last `just nix-build` result
nix-verify:
    sh scripts/verify_nix_build.sh ./result
    sh scripts/verify_nix_shell_env.sh ./result
    sh scripts/verify_nix_links.sh ./result
    sh scripts/verify_nix_apps.sh ./result

# Activate the last `just nix-build` result (asks for the sudo password)
nix-switch:
    nix run '.#switch'

# Return to the previous generation (asks for the sudo password)
nix-rollback:
    nix run '.#rollback'

# Evaluate every configuration and run the flake's checks
nix-check:
    nix flake check --max-jobs 2 --cores 2

# Move every flake input, or only the named ones
nix-update *inputs:
    nix run '.#update' -- {{ inputs }}

# Move a tool or app from nix/packages (list | outdated | <name> [--now] [--version <version>])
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
