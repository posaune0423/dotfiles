{
  inputs,
  lib,
  self,
  withSystem,
  ...
}:
let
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
            username = if ownAccount then localUser else username;
            inherit stages;
          }
          // lib.filterAttrs (_: value: value != null) { inherit homeDirectory hostName; };
        }
      ]
      ++ lib.optional (ownAccount && builtins.pathExists privateModule) privateModule
      ++ modules;
    };

  # The macOS account name and machine-private services stay out of this public
  # repository. `just build` evaluates with --impure, which lets these reads
  # work; pure evaluation can only build hosts that name their account.
  localUser =
    let
      user = builtins.getEnv "USER";
    in
    if user == "" || user == "root" then
      throw "evaluate this configuration as your own user with --impure (just build)"
    else
      user;
  privateModule = /. + "${builtins.getEnv "HOME"}/.config/dotfiles-private/darwin.nix";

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
