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
            apps = import ../apps.nix pkgs;
            twice =
              lib.intersectLists casks (apps.casks ++ apps.user) ++ lib.intersectLists apps.casks apps.user;
            unknown = lib.subtractLists (lib.attrNames pkgs.dotfilesApps) apps.user;
          in
          assert lib.assertMsg (
            unknown == [ ]
          ) "in `user` of nix/apps.nix but not in apps.json: ${toString unknown}";
          assert lib.assertMsg (twice == [ ]) "installed twice (Brewfile, nix/apps.nix): ${toString twice}";
          pkgs.emptyFile;
      };
    };
}
