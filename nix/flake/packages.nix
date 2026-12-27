{ self, ... }:
{
  perSystem =
    { lib, pkgs, ... }:
    {
      packages =
        lib.filterAttrs (_: lib.meta.availableOn pkgs.stdenv.hostPlatform) pkgs.dotfiles
        // lib.optionalAttrs pkgs.stdenv.hostPlatform.isDarwin (
          pkgs.dotfilesApps
          // {
            inherit (pkgs) dotfiles-apps dotfiles-seed;
            system = self.darwinConfigurations.ci.system;
            system-all-stages = self.darwinConfigurations.ci-all-stages.system;
          }
        );

      devShells.default = pkgs.mkShellNoCC {
        packages = with pkgs; [
          bun
          fish
          jq
          just
          nixfmt
          shellcheck
          shfmt
          stylua
          taplo
        ];
      };

      formatter = pkgs.nixfmt-tree;
    };
}
