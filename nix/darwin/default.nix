{
  config,
  lib,
  pkgs,
  ...
}:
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
    ./defaults.nix
    ./homebrew.nix
    ./network.nix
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
      openclaw = stage "Run the OpenClaw gateway from Nix instead of mise.";
      tailscaled = stage "Run tailscaled from Nix instead of Homebrew.";
      networkProfile = stage "Apply the active TCP sysctl profile at boot.";
    };
  };

  config = {
    system.stateVersion = 6;
    system.primaryUser = cfg.username;
    users.users.${cfg.username}.home = "/Users/${cfg.username}";

    # One stable directory: scripts and services use /run/current-system/sw/bin
    # instead of a path with a version in it.
    environment.systemPackages = import ../tools.nix pkgs;

    nix.settings = {
      experimental-features = [
        "nix-command"
        "flakes"
      ];
      max-jobs = 2;
      cores = 2;
    };

    # /etc/zshenv and /etc/zshrc only load the Nix environment. Completion and
    # the prompt belong to .config/zsh.
    programs.zsh = {
      enable = true;
      enableCompletion = false;
      enableBashCompletion = false;
      promptInit = "";
    };
    # The login shell stays the fish outside the Nix store, so a login still
    # works when /nix is not mounted.
    environment.shells = [
      "/usr/local/bin/fish"
      pkgs.fish
    ];

    # Keep what this Mac already has: Touch ID for sudo, and every SSH host key
    # (naming a subset would change the key that known clients expect).
    security.pam.services.sudo_local.touchIdAuth = true;
    services.openssh.hostKeys = [ ];

    services.tailscale.enable = cfg.stages.tailscaled;

    home-manager = {
      useGlobalPkgs = true;
      useUserPackages = true;
      users.${cfg.username} = import ../home;
      extraSpecialArgs.dotfiles = cfg;
    };
  };
}
