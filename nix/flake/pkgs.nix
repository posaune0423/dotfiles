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
          (import ./ffmpeg-backports.nix {
            nixpkgsRev = inputs.nixpkgs.rev or null;
            # Add an exact revision only after verifying all five fixes in its FFmpeg source or patches.
            # If an update is blocked, keep the last verified pin and its backports.
            verifiedNixpkgsRevisions = [ ];
          })
          (final: prev: {
            # GHSA-88q7-hhwg-wjmg is fixed upstream in Neovim 0.13.1.
            neovim-unwrapped =
              if prev.lib.versionOlder prev.neovim-unwrapped.version "0.13.1" then
                prev.neovim-unwrapped.overrideAttrs (old: {
                  patches = (old.patches or [ ]) ++ [
                    (final.fetchurl {
                      url = "https://github.com/neovim/neovim/commit/10a250cfb2c04565c85d82b2b33e48a47262683a.diff";
                      hash = "sha256-NvHG33pBH3llUTc5JEEGYxbOGi2Xocy7em75SgDgJnk=";
                    })
                  ];
                })
              else
                prev.neovim-unwrapped;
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
