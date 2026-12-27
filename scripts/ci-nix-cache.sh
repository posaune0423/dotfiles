#!/bin/sh
# Keep the packages that this repository builds itself between CI runs.
#   sh scripts/ci-nix-cache.sh use <folder>    let Nix take packages from the folder
#   sh scripts/ci-nix-cache.sh save <folder>   fill the folder from the Nix store
# The folder goes into the GitHub Actions cache. It holds only packages marked
# `ciCache` in nix/packages: free software, no vendor app, nothing unfree, and
# nothing that cache.nixos.org has.
set -eu

folder="$2"
case "$1" in
  use)
    mkdir -p "$folder"
    # The daemon reads as root and takes unsigned packages only from this folder.
    printf 'extra-substituters = file://%s?trusted=1\n' "$folder" | sudo tee -a /etc/nix/nix.conf > /dev/null
    if [ "$(uname)" = Darwin ]; then
      sudo launchctl kickstart -k system/org.nixos.nix-daemon
    else
      sudo systemctl restart nix-daemon
    fi
    ;;
  save)
    # shellcheck disable=SC2016 # a Nix expression
    nix eval --raw ".#packages.$(nix eval --impure --raw --expr builtins.currentSystem)" --apply \
      'all: builtins.concatStringsSep "" (map (p: "${p.outPath}\n") (builtins.filter (p: p.ciCache or false) (builtins.attrValues all)))' |
      while read -r path; do
        # A pull request builds only what changed.
        if [ -e "$path" ]; then echo "$path"; fi
      done > "$folder.paths"
    rm -rf "$folder"
    mkdir -p "$folder"
    if [ -s "$folder.paths" ]; then
      xargs nix copy --to "file://$folder?compression=zstd" < "$folder.paths"
      # The copy includes what the packages need. Drop what comes from Nix itself.
      grep -lE '^Sig: cache\.nixos\.org-1:' "$folder"/*.narinfo | while read -r info; do
        rm "$folder/$(sed -n 's/^URL: //p' "$info")" "$info"
      done
    fi
    rm "$folder.paths"
    du -sh "$folder"
    ;;
  *)
    sed -n '3,4s/^# *//p' "$0" >&2
    exit 2
    ;;
esac
