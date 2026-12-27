# The one nixpkgs instance that packages, checks, and hosts share.
{ inputs, ... }:
{
  perSystem =
    { pkgs, system, ... }:
    {
      # So that a check on one system can look at the packages of another.
      legacyPackages = pkgs;

      _module.args.pkgs = import inputs.nixpkgs {
        inherit system;
        config = import ./unfree.nix inputs.nixpkgs.lib;
        overlays = [
          (final: prev: {
            # GHSA-88q7-hhwg-wjmg: drop once nixpkgs includes the upstream fix.
            neovim-unwrapped = prev.neovim-unwrapped.overrideAttrs (old: {
              patches = (old.patches or [ ]) ++ [
                (final.fetchurl {
                  url = "https://github.com/neovim/neovim/commit/10a250cfb2c04565c85d82b2b33e48a47262683a.diff";
                  hash = "sha256-NvHG33pBH3llUTc5JEEGYxbOGi2Xocy7em75SgDgJnk=";
                })
              ];
            });
            dotfiles = import ../packages final;
            dotfilesApps = import ../packages/apps.nix final (final.lib.importJSON ../packages/apps.json);
            dotfiles-apps = final.callPackage ../packages/dotfiles-apps.nix {
              nixpkgs = inputs.nixpkgs.outPath;
              names = (import ../apps.nix final).user;
            };
            dotfiles-seed = final.callPackage ../packages/dotfiles-seed.nix {
              nixpkgs = inputs.nixpkgs.outPath;
            };
            postgresql-client = final.callPackage ../packages/postgresql-client.nix { };
          })
        ];
      };
    };
}
