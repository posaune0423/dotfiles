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
      username,
      stages ? { },
      modules ? [ ],
    }:
    inputs.nix-darwin.lib.darwinSystem {
      modules = [
        inputs.home-manager.darwinModules.home-manager
        ../modules/darwin
        {
          nixpkgs.pkgs = withSystem "aarch64-darwin" ({ pkgs, ... }: pkgs);
          system.configurationRevision = self.rev or self.dirtyRev or null;
          dotfiles = { inherit username stages; };
        }
      ]
      ++ modules;
    };

  # The macOS account name and machine-private services stay out of this public
  # repository. `just nix-build` evaluates with --impure, which lets these reads
  # work; pure evaluation can only build the `ci` systems.
  localUser =
    let
      user = builtins.getEnv "USER";
    in
    if user == "" || user == "root" then
      throw "evaluate this configuration as your own user with --impure (just nix-build)"
    else
      user;
  privateModule = /. + "${builtins.getEnv "HOME"}/.config/dotfiles-private/darwin.nix";
in
{
  flake.darwinConfigurations = {
    # This Mac. Its stages are turned on one at a time (docs/nix-migration.md).
    default = mkDarwin {
      username = localUser;
      modules = lib.optional (builtins.pathExists privateModule) privateModule;
    };
    # The same systems with the CI runner's account, for pure evaluation.
    ci = mkDarwin { username = "runner"; };
    ci-all-stages = mkDarwin {
      username = "runner";
      stages = {
        appUpdates = true;
        openclaw = true;
        tailscaled = true;
        networkProfile = true;
      };
    };
  };
}
