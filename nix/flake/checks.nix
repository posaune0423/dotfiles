# Checks of the macOS configuration. The others are in shared-checks.nix.
{ self, lib, ... }:
{
  perSystem =
    { pkgs, ... }:
    let
      example = self.darwinConfigurations.example-mac.config;
      exampleHome = example.home-manager.users.${example.dotfiles.username};
    in
    {
      # Decided while Nix reads the configuration, so CI evaluates them on Linux.
      checks = lib.mkIf pkgs.stdenv.hostPlatform.isDarwin {
        # A second Mac takes one file in nix/hosts/darwin. This builds the one of
        # `example-mac`, whose home is outside /Users: any /Users path is hard-coded.
        example-mac =
          pkgs.runCommand "example-mac"
            {
              darwin = example.system.build.toplevel;
              generation = exampleHome.home.activationPackage;
              inherit (example.dotfiles)
                username
                homeDirectory
                hostName
                checkout
                ;
              links = lib.concatStrings (
                lib.mapAttrsToList (target: source: "${target}\t${source}\n") exampleHome.dotfiles.links
              );
            }
            ''
              grep -qF -- "--set LocalHostName $hostName" "$darwin/activate"
              grep -qF -- "--user=$username" "$darwin/activate"
              grep -qF "$homeDirectory" "$generation/activate"
              # dscl paths name records of the user database, not folders.
              if grep -nE '/Users/|runner' "$darwin/activate" "$generation/activate" "$darwin"/Library/Launch*/* |
                grep -v 'dscl \. '; then
                echo "the lines above name another account or home folder" >&2
                exit 1
              fi
              printf '%s' "$links" | while IFS=$'\t' read -r target source; do
                found="$(readlink "$(readlink "$generation/home-files/$target")" || true)"
                if [ "$found" != "$checkout/$source" ]; then
                  echo "$target leads to $found, not to $checkout/$source" >&2
                  exit 1
                fi
                echo "$found" >> "$out"
              done
              [ -s "$out" ]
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
            seedCasks = lib.mapAttrsToList (name: seed: seed.cask or name) (
              lib.importJSON ../packages/seeds.json
            );
          in
          assert lib.assertMsg (
            unknown == [ ]
          ) "in `user` of nix/apps.nix but not in apps.json: ${toString unknown}";
          assert lib.assertMsg (twice == [ ]) "installed twice (Brewfile, nix/apps.nix): ${toString twice}";
          # The mapped casks may already have been removed from the Brewfile.
          assert lib.assertMsg (
            lib.length seedCasks == lib.length (lib.unique seedCasks)
          ) "more than one seed maps to the same Homebrew cask";
          pkgs.emptyFile;
      };
    };
}
