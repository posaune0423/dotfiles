#---------------------------
# Nix tools first, behind mise shims
#---------------------------
# Tool installers prepend their own bin directories from conf.d (Vite+ puts
# node / npm / pnpm in ~/.vite-plus/bin; rustup, Solana and others add theirs).
# This file sorts after them, so every global tool resolves from Nix. Commands
# only those directories provide, such as `vp`, stay reachable behind it.
#
# mise shims go in front of Nix on purpose: a shim runs the version the current
# project pins, and passes through to the Nix tool when it pins nothing. The guard
# between them stops node, python, and ruby from passing through when the project
# does pin a version.
#---------------------------
set -l nix_bin (set -q DOTFILES_NIX_BIN; and echo $DOTFILES_NIX_BIN; or echo /run/current-system/sw/bin)
# macOS and NixOS have a system profile. Any other Linux has the tools in the
# profile of the user, and Nix itself in the default one.
if not test -d $nix_bin; and test -d $HOME/.nix-profile/bin
    set nix_bin $HOME/.nix-profile/bin
    if test -d /nix/var/nix/profiles/default/bin
        fish_add_path --path --append /nix/var/nix/profiles/default/bin
    end
    set -gx LOCALE_ARCHIVE $HOME/.nix-profile/lib/locale/locale-archive
end
set -l mise_data_dir (set -q MISE_DATA_DIR; and echo $MISE_DATA_DIR; or echo $HOME/.local/share/mise)
for dir in $nix_bin $HOME/.config/mise/guard $mise_data_dir/shims
    if test -d $dir
        fish_add_path --path --move --prepend $dir
    end
end
