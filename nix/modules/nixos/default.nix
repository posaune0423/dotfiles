# NixOS around the shared home modules. Disks and hardware stay in the file of the
# machine (nix/hosts/linux).
{
  config,
  lib,
  pkgs,
  ...
}:
let
  cfg = config.dotfiles;
in
{
  imports = [ ../host.nix ];

  dotfiles.homeDirectory = lib.mkDefault "/home/${cfg.username}";
  system.stateVersion = "26.11";
  networking.hostName = lib.mkIf (cfg.hostName != null) cfg.hostName;

  # No password is set here, also no default one: nobody can sign in until
  # `passwd` ran during the installation (docs/new-linux.md).
  users.users.${cfg.username} = {
    isNormalUser = true;
    home = cfg.homeDirectory;
    extraGroups = [ "wheel" ];
    shell = pkgs.fish;
  };
  programs.fish.enable = true;

  networking.firewall.enable = true;
  # Off unless the machine file sets services.openssh.enable. NixOS then also
  # opens its port. Keys only, and never as root.
  services.openssh.settings = {
    PasswordAuthentication = false;
    KbdInteractiveAuthentication = false;
    PermitRootLogin = "no";
  };

  # The 1Password app comes with a desktop. Its own module gives `op` the rights
  # that the connection to the app needs.
  programs._1password-gui = {
    enable = lib.mkDefault config.services.displayManager.enable;
    polkitPolicyOwners = [ cfg.username ];
  };
  programs._1password.enable = lib.mkDefault config.programs._1password-gui.enable;
  # Changes nothing until the switch for 1Password is on (docs/secrets.md).
  # ~/.ssh/config is read first and still wins.
  programs.ssh.extraConfig = builtins.readFile ../../../.config/git/1password/ssh-linux.conf;

  # Programs that mise and npm download expect the usual C library.
  programs.nix-ld.enable = true;
  i18n.defaultLocale = "en_US.UTF-8";
  nix.settings.experimental-features = [
    "nix-command"
    "flakes"
  ];

  environment.systemPackages = (import ../../linux-tools.nix pkgs).available;
  home-manager = {
    useGlobalPkgs = true;
    useUserPackages = true;
    users.${cfg.username}.imports = [ ../home ];
    extraSpecialArgs.host = cfg;
  };
}
