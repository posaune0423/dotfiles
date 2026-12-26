# The one nixpkgs instance that packages, checks, and hosts share.
{ inputs, ... }:
{
  perSystem =
    { system, ... }:
    {
      _module.args.pkgs = import inputs.nixpkgs {
        inherit system;
        config = import ./unfree.nix inputs.nixpkgs.lib;
        overlays = [
          (final: _: {
            dotfiles = import ../packages final;
            dotfilesApps = import ../packages/apps.nix final (final.lib.importJSON ../packages/apps.json);
            dotfiles-seed = final.callPackage ../packages/dotfiles-seed.nix {
              nixpkgs = inputs.nixpkgs.outPath;
            };
            postgresql-client = final.callPackage ../packages/postgresql-client.nix { };
          })
        ];
      };
    };
}
