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
    ./applications.nix
    ./defaults.nix
    ./homebrew.nix
    ./network.nix
    ./packages.nix
    ./system.nix
    ./tailscale.nix
  ];

  options.dotfiles = {
    username = lib.mkOption {
      type = lib.types.str;
      description = "macOS account that owns the links, defaults, and login services.";
    };
    checkout = lib.mkOption {
      type = lib.types.str;
      default = "/Users/${cfg.username}/ghq/github.com/posaune0423/dotfiles";
      description = "Clone the dotfile links point into, so apps can keep editing their config.";
    };
    # Each of these can cut a running service or remote access, so each moves
    # to Nix in its own switch with its own rollback.
    stages = {
      seedApps = stage "Place missing self-updating apps from Nix instead of Homebrew.";
      openclaw = stage "Run the OpenClaw gateway from Nix instead of mise.";
      tailscaled = stage "Run tailscaled from Nix instead of Homebrew.";
      networkProfile = stage "Apply the active TCP sysctl profile at boot.";
    };
  };

  config.home-manager = {
    useGlobalPkgs = true;
    useUserPackages = true;
    users.${cfg.username} = import ../home;
    extraSpecialArgs.host = cfg;
  };
}
