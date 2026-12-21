# Repository task runner. Run `just` to list recipes.

set shell := ["sh", "-eu", "-c"]

# List recipes
[private]
default:
    @just --list --unsorted

# Run dotfiles installer
install:
    ./install.sh

# Update Homebrew (formulae + casks), Mac App Store apps, and mise tools
update:
    ./scripts/update.sh

# Check, pin, or bump Homebrew formulae held by Brewfile.lock (check | pin | bump <formula>)
brew-lock *args="check":
    ./scripts/brew-lock.sh {{ args }}

# Install Blender Lab MCP, update one Codex profile, or remove the old Blender 5.0 add-on
blender-mcp action="setup":
    @bun install --frozen-lockfile --ignore-scripts --silent
    BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 bun --no-env-file --no-install scripts/blender-mcp.ts {{quote(action)}}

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
