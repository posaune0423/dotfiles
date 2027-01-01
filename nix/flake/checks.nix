# Checks of the macOS configuration. The others are in shared-checks.nix.
{ self, lib, ... }:
{
  perSystem =
    { pkgs, ... }:
    let
      ci = self.darwinConfigurations.ci.config;
      home = ci.home-manager.users.runner;

      resourceHome = self.darwinConfigurations.ci-resource-controls.config.home-manager.users.runner;
      commandNames = [
        "dotfiles-generated"
        "dotfiles-chrome-memory-saver"
      ];
      resourcePackages = lib.filter (package: lib.elem (lib.getName package) commandNames);
      resourceCommands = resourcePackages resourceHome.home.packages;
      resourceJob = builtins.head resourceHome.launchd.agents.dotfiles-generated.config.ProgramArguments;
      extension = "Library/Application Support/Google/Chrome/External Extensions/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.json";

      example = self.darwinConfigurations.example-mac.config;
      exampleHome = example.home-manager.users.${example.dotfiles.username};
    in
    {
      # Decided while Nix reads the configuration, so CI evaluates them on Linux.
      checks = lib.mkIf pkgs.stdenv.hostPlatform.isDarwin {
        resource-controls =
          assert resourcePackages home.home.packages == [ ];
          assert !(home.launchd.agents.dotfiles-generated.enable or false);
          assert lib.sort builtins.lessThan (map lib.getName resourceCommands)
            == lib.sort builtins.lessThan commandNames;
          assert resourceHome.home.file.${extension}.enable;
          pkgs.runCommand "mac-resource-controls"
            {
              nativeBuildInputs = resourceCommands;
              inherit resourceJob;
            }
            ''
              grep -qF 'report' "$resourceJob"
              grep -qF '"delete":false' "$(command -v dotfiles-generated)"
              grep -qF '/Users/runner' "$(command -v dotfiles-generated)"
              grep -qF 'dotfiles-generated-ci' "$(command -v dotfiles-generated)"
              grep -qF 'enabled' "$(command -v dotfiles-chrome-memory-saver)"
              touch "$out"
            '';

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
              if ! grep -qF 'check-app-management' "$generation/activate" ||
                grep -nE 'tccutil|SystemPolicyAppBundles|\.DS_Store' "$generation/activate"; then
                echo "Home Manager activation is missing the safe App Management check" >&2
                exit 1
              fi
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

        colima = lib.mkIf (pkgs.stdenv.hostPlatform.system == "aarch64-darwin") (
          let
            checkActivation = pkgs.writeShellScript "check-colima-activation" ''
              set -eu
              ${exampleHome.home.activation.checkColimaPlugins.data}
            '';
            readlinkWithoutOptions = pkgs.writeShellScriptBin "readlink" ''
              if [ "$#" != 1 ]; then
                echo "readlink in PATH does not support options" >&2
                exit 1
              fi
              exec ${pkgs.coreutils}/bin/readlink "$1"
            '';
          in
          pkgs.runCommand "colima-cli" { nativeBuildInputs = [ pkgs.file pkgs.darwin.DarwinTools ]; } ''
            export HOME="$(mktemp -d)"
            export XDG_CONFIG_HOME="$HOME/config" XDG_CACHE_HOME="$HOME/cache"
            export XDG_DATA_HOME="$HOME/data" XDG_STATE_HOME="$HOME/state"
            export COLIMA_HOME="$HOME/colima" LIMA_HOME="$HOME/lima"
            export DOCKER_CONFIG="$HOME/.docker" DOCKER_HOST="unix://$HOME/no-daemon.sock"
            unset DOCKER_CONTEXT
            mkdir -p "$DOCKER_CONFIG/cli-plugins" "$COLIMA_HOME"

            newGenPath="$PWD/new-generation"
            oldGenPath="$PWD/old-generation"
            oldFiles="$(pwd -P)/old-files"
            mkdir -p "$newGenPath" "$oldGenPath" "$oldFiles/.docker/cli-plugins"
            ln -s "${exampleHome.home-files}" "$newGenPath/home-files"
            ln -s "$oldFiles" "$oldGenPath/home-files"
            check_plugins() {
              PATH="${readlinkWithoutOptions}/bin:$PATH" oldGenPath="$1" newGenPath="$2" ${checkActivation}
            }
            check_plugins "" "$newGenPath"
            for plugin in docker-compose docker-buildx; do
              ln -s "${exampleHome.home-files}/.docker/cli-plugins/$plugin" "$oldFiles/.docker/cli-plugins/$plugin"
              ln -s "$oldFiles/.docker/cli-plugins/$plugin" "$DOCKER_CONFIG/cli-plugins/$plugin"
            done
            check_plugins "$oldGenPath" "$newGenPath"
            if check_plugins "$oldGenPath" "$PWD/missing-generation"; then
              echo "Accepted a missing new Home Manager generation" >&2
              exit 1
            fi
            for plugin in docker-compose docker-buildx; do
              ln -sf "${exampleHome.home-files}/.docker/cli-plugins/$plugin" "$DOCKER_CONFIG/cli-plugins/$plugin"
            done
            check_plugins "$PWD/missing-generation" "$newGenPath"

            ${pkgs.colima}/bin/colima version
            grep -Fq '${pkgs.krunkit}/bin' ${pkgs.colima}/bin/colima
            file ${pkgs.krunkit}/bin/krunkit | grep -F arm64
            ${pkgs.krunkit}/bin/krunkit --version
            ${pkgs.docker-client}/bin/docker compose version
            ${pkgs.docker-client}/bin/docker buildx version
            touch "$out"
          ''
        );
      };
    };
}
