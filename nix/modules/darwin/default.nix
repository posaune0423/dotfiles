{ config, lib, ... }:
let
  cfg = config.dotfiles;
  stage =
    description:
    lib.mkOption {
      type = lib.types.bool;
      default = false;
      inherit description;
    };
in
{
  imports = [
    ../host.nix
    ./activation-coordinator.nix
    ./applications.nix
    ./defaults.nix
    ./homebrew.nix
    ./idle.nix
    ./network.nix
    ./packages.nix
    ./resource-controls.nix
    ./system.nix
    ./tailscale.nix
    ./users.nix
  ];

  options.dotfiles = {
    # Each of these can cut a running service or remote access, so each moves
    # to Nix in its own switch with its own rollback.
    stages = {
      appUpdates = stage "Apply new versions of the `user` apps in nix/apps.nix every half hour.";
      loginApps = stage "Open the apps in nix/login-apps.nix at login.";
      seedApps = stage "Place missing self-updating apps from Nix instead of Homebrew.";
      tailscaled = stage "Run tailscaled from Nix instead of Homebrew.";
      networkProfile = stage "Apply the active TCP sysctl profile at boot.";
    };
  };

  config.dotfiles.homeDirectory = lib.mkDefault "/Users/${cfg.username}";

  config.home-manager = {
    useGlobalPkgs = true;
    useUserPackages = true;
    users.${cfg.username}.imports = [
      ../home
      ../home/darwin
    ];
    extraSpecialArgs.host = cfg;
  };
}
