{ self, ... }:
{
  perSystem =
    { pkgs, ... }:
    {
      packages =
        pkgs.dotfiles
        // pkgs.dotfilesApps
        // {
          inherit (pkgs) dotfiles-seed;
          system = self.darwinConfigurations.ci.system;
          system-all-stages = self.darwinConfigurations.ci-all-stages.system;
        };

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
