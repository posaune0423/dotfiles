{
  config,
  lib,
  pkgs,
  ...
}:
let
  inherit (config.dotfiles) username homeDirectory hostName;
in
{
  system.stateVersion = 6;
  system.primaryUser = username;
  users.users.${username}.home = homeDirectory;
  networking.hostName = lib.mkDefault hostName;
  networking.computerName = lib.mkDefault hostName;

  nix.settings = {
    experimental-features = [
      "nix-command"
      "flakes"
    ];
    max-jobs = 2;
    cores = 2;
  };

  # Changes nothing until the switch for 1Password is on (docs/secrets.md).
  # ~/.ssh/config is read first and still wins.
  programs.ssh.extraConfig = builtins.readFile ../../../.config/git/1password/ssh-macos.conf;

  # .config/zsh and .config/fish build PATH and EDITOR. nix-darwin's /etc/zshenv
  # and /etc/bashrc would replace the inherited PATH and export EDITOR=nano in
  # every new shell. That also drops the folder of the `rm` guard that Orca puts
  # first for its agents. scripts/verify_nix_shell_env.sh checks this.
  programs.zsh.enable = false;
  programs.bash.enable = false;
  # The login shell stays the fish outside the Nix store, so a login still
  # works when /nix is not mounted.
  environment.shells = [
    "/usr/local/bin/fish"
    pkgs.fish
  ];

  # Signed apps may still receive connections: the other options keep the value
  # the Mac has. docs/manual-steps.md lists what to try after this is turned on.
  networking.applicationFirewall.enable = true;

  # Keep what this Mac already has: Touch ID for sudo, and every SSH host key
  # (naming a subset would change the key that known clients expect).
  security.pam.services.sudo_local.touchIdAuth = true;
  services.openssh.hostKeys = [ ];
}
