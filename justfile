# Repository task runner. Run `just` to list recipes.

set shell := ["sh", "-eu", "-c"]

# List recipes
[private]
default:
    @just --list --unsorted

# Build this Mac's environment into ./result, list what changes, and test it (changes nothing)
[group('daily')]
build:
    nix run '.#build'

# Make the tested ./result the running environment (asks for the sudo password)
[group('daily')]
[positional-arguments]
apply *args:
    nix run '.#apply' -- "$@"

# Compare this Mac with the config: settings, tools, apps, and the clone (changes nothing)
[group('daily')]
[positional-arguments]
check-drift *args:
    nix run '.#check-drift' -- "$@"

# Return to the environment before the last apply (asks for the sudo password)
[group('daily')]
rollback:
    nix run '.#rollback'

# Move all flake inputs and pinned tools and apps, or only <name> [--now | --version <version>]
[group('daily')]
[positional-arguments]
update *args:
    @bun --no-env-file --no-install scripts/nix-bump.ts "$@"

# Run every check: lint, flake, and tests (scripts/checks.txt)
[group('daily')]
check:
    @sh scripts/run-checks.sh < scripts/checks.txt

# Check formatting and run shellcheck (the quick part of check)
[group('daily')]
lint:
    ./scripts/format.sh --check
    @echo "Running shellcheck..."
    @shellcheck -S error -s sh install.sh .config/mise/path.sh
    @shellcheck -S error -s bash .bash_profile .zshenv .zprofile .zshrc
    @echo "Done."

# Rewrite files with the formatters
[group('daily')]
format:
    ./scripts/format.sh

# Show or apply the app-switching shortcuts (status | table | validate | [--dry-run] apply)
[group('one feature')]
[positional-arguments]
app-shortcuts *args="status":
    bun --no-env-file --no-install scripts/macos-app-shortcuts.ts "$@"

# Set up Blender's MCP server (setup | migrate | verify | codex | cleanup)
[group('one feature')]
[positional-arguments]
setup-blender-mcp *args="setup":
    @bun install --frozen-lockfile --ignore-scripts --silent
    @BUN_RUNTIME_TRANSPILER_CACHE_PATH=0 bun --no-env-file --no-install scripts/blender-mcp.ts "$@"

# Update Homebrew and App Store apps
[group('until the move to Nix is finished')]
update-homebrew:
    ./scripts/update.sh

# Hold Homebrew formulae at the versions in Brewfile.lock (check | pin | bump <formula>)
[group('until the move to Nix is finished')]
pin-homebrew *args="check":
    ./scripts/brew-lock.sh {{ args }}

# List files outside this repository that still name a mise path
[group('until the move to Nix is finished')]
[positional-arguments]
find-mise-paths *args:
    @sh scripts/find-mise-paths.sh "$@"

# Link the dotfiles without Nix, then set up MCP and Superwhisper (install.sh)
[group('until the move to Nix is finished')]
setup:
    ./install.sh
