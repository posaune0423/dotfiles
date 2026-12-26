#!/bin/sh
# Build this Mac's environment into ./result, list what changes, and test it.
# ./result-checked points to the same build only after every test passed;
# scripts/apply.sh refuses any other build. Called by `nix run .#build`.
set -eu

cd "$(dirname -- "$0")/.."
rm -f result-checked

nix build --impure --max-jobs 2 --cores 2 --out-link result \
  '.#darwinConfigurations.default.system' "$@"
if [ -e /run/current-system ]; then
  nix store diff-closures /run/current-system ./result
fi

sh scripts/run-checks.sh << 'EOF'
sh scripts/verify_nix_build.sh ./result
sh scripts/verify_nix_shell_env.sh ./result
sh scripts/verify_nix_links.sh ./result
sh scripts/verify_nix_apps.sh ./result
EOF
ln -s "$(readlink -f result)" result-checked
