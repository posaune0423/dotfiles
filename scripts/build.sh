#!/bin/sh
# Build this machine's environment into ./result, list what changes, and test it.
# ./result-checked points to the same build only after every test passed;
# scripts/apply.sh refuses any other build. Called by `nix run .#build`.
#   sh scripts/build.sh [<output of the flake> [<option for nix build>...]]
set -eu

cd "$(dirname -- "$0")/.."
build_dir="${DOTFILES_BUILD_DIR:-.}"
mkdir -p "$build_dir"
result="$build_dir/result"
checked="$build_dir/result-checked"
rm -f "$checked"
output="${1:-darwinConfigurations.default.system}"
[ "$#" -eq 0 ] || shift

nix build --impure --max-jobs 2 --cores 2 --out-link "$result" \
  ".#$output" "$@"
active="${DOTFILES_PROFILE:-/run/current-system}"
if [ -e "$active" ]; then
  nix store diff-closures "$active" "$result"
fi

# The tests that only a Mac needs say so and pass on Linux.
export DOTFILES_TEST_RESULT="$result"
sh scripts/run-checks.sh << 'EOF'
sh scripts/verify_nix_build.sh "$DOTFILES_TEST_RESULT"
sh scripts/verify_nix_shell_env.sh "$DOTFILES_TEST_RESULT"
sh scripts/verify_nix_links.sh "$DOTFILES_TEST_RESULT"
sh scripts/verify_nix_apps.sh "$DOTFILES_TEST_RESULT"
EOF
ln -s "$(readlink -f "$result")" "$checked"
