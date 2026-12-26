{ self, lib, ... }:
{
  perSystem =
    { pkgs, ... }:
    let
      ci = self.darwinConfigurations.ci.config;
      home = ci.home-manager.users.runner;
    in
    {
      checks = {
        # Leaving Nix runs install.sh again, so both must link the same files.
        # The installer links .vscode in a loop over editors, so it is left out.
        links =
          pkgs.runCommand "links-match-installer"
            {
              nix = lib.concatLines (lib.unique (lib.attrValues home.dotfiles.links));
              installer = ../../install.sh;
              passAsFile = [ "nix" ];
            }
            ''
              sed -nE 's/^ *link_item "\$DOTFILES_DIR\/([^"]+)".*/\1/p' "$installer" | sort -u > installer
              [ -s installer ]
              grep -v "^$\|^\.vscode/" "$nixPath" | sort -u | diff -u installer - | tee "$out"
              [ ! -s "$out" ]
            '';

        # An app that both Homebrew and Nix install ends up on the Mac twice.
        apps =
          let
            casks = lib.concatMap (
              line:
              let
                name = builtins.match ''cask "([^"]+)".*'' line;
              in
              if name == null then [ ] else name
            ) (lib.splitString "\n" (builtins.readFile ../../.config/homebrew/Brewfile));
            seedCasks = lib.mapAttrsToList (name: seed: seed.cask or name) (
              lib.importJSON ../packages/seeds.json
            );
            twice = lib.intersectLists casks (import ../apps.nix pkgs).casks;
          in
          # A seed whose line is not in the Brewfile would not be taken out of it.
          assert lib.assertMsg (
            lib.subtractLists casks seedCasks == [ ]
          ) "in seeds.json but not in the Brewfile: ${toString (lib.subtractLists casks seedCasks)}";
          assert lib.assertMsg (twice == [ ]) "in both Brewfile and nix/apps.nix: ${toString twice}";
          pkgs.emptyFile;
      };
    };
}
