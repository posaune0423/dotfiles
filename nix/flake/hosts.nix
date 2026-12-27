{
  inputs,
  lib,
  self,
  withSystem,
  ...
}:
let
  account = import ./local-account.nix;

  mkDarwin =
    {
      username ? null,
      homeDirectory ? null,
      hostName ? null,
      stages ? { },
      modules ? [ ],
    }:
    let
      ownAccount = username == null;
    in
    inputs.nix-darwin.lib.darwinSystem {
      modules = [
        inputs.home-manager.darwinModules.home-manager
        ../modules/darwin
        {
          nixpkgs.pkgs = withSystem "aarch64-darwin" ({ pkgs, ... }: pkgs);
          system.configurationRevision = self.rev or self.dirtyRev or null;
          dotfiles = {
            username = if ownAccount then account.user else username;
            inherit stages;
          }
          // lib.filterAttrs (_: value: value != null) { inherit homeDirectory hostName; };
        }
      ]
      ++ lib.optionals ownAccount (account.privateModule "darwin.nix")
      ++ modules;
    };

  # One file per Mac in nix/hosts/darwin holds the arguments of mkDarwin.
  macs = lib.mapAttrs' (
    file: _:
    lib.nameValuePair (lib.removeSuffix ".nix" file) (mkDarwin (import (../hosts/darwin + "/${file}")))
  ) (builtins.readDir ../hosts/darwin);
in
{
  flake.darwinConfigurations = lib.attrsets.unionOfDisjoint macs {
    # The system of `default` with the CI runner's account, for pure evaluation.
    ci = mkDarwin { username = "runner"; };
    ci-resource-controls = mkDarwin {
      username = "runner";
      modules = [
        {
          dotfiles.resourceControls = {
            generated = {
              enable = true;
              schedule = true;
              directoryName = "dotfiles-generated-ci";
              maxBytes = 1048576;
              retentionDays = 7;
            };
            chromeMemorySaver.mode = "enabled";
          };
          home-manager.users.runner.programs.google-chrome.extensions = [
            "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
          ];
        }
      ];
    };
    ci-all-stages = mkDarwin {
      username = "runner";
      stages = {
        appUpdates = true;
        loginApps = true;
        seedApps = true;
        tailscaled = true;
        networkProfile = true;
      };
    };
  };
}
