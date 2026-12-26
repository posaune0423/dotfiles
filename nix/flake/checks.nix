{ self, lib, ... }:
{
  perSystem =
    { pkgs, ... }:
    let
      ci = self.darwinConfigurations.ci.config;
      home = ci.home-manager.users.runner;
    in
    {
      # Decided while Nix reads the configuration, so Linux can run them as well.
      checks = {
        # Leaving Nix runs install.sh again, so both must link the same files.
        # The installer links .vscode in a loop over editors, so it is left out.
        links =
          let
            nix = lib.unique (
              lib.filter (source: !lib.hasPrefix ".vscode/" source) (lib.attrValues home.dotfiles.links)
            );
            installer = lib.concatMap (
              line:
              let
                source = builtins.match ''[ ]*link_item "\$DOTFILES_DIR/([^"]+)".*'' line;
              in
              if source == null then [ ] else source
            ) (lib.splitString "\n" (builtins.readFile ../../install.sh));
            missing = lib.subtractLists nix installer ++ lib.subtractLists installer nix;
          in
          assert lib.assertMsg (installer != [ ]) "found no link_item line in install.sh";
          assert lib.assertMsg (
            missing == [ ]
          ) "only one of install.sh and the Nix links has: ${toString missing}";
          pkgs.emptyFile;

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
