# Homebrew installs only what .config/homebrew/Brewfile declares: App Store apps
# and what cannot come from nix/tools.nix or nix/apps.nix.
{ config, lib, pkgs, ... }:
let
  brewfile = builtins.readFile ../../../.config/homebrew/Brewfile;
  inherit (config.dotfiles) checkout homeDirectory stages username;
  karabiner = config.home-manager.users.${username}.dotfiles.links.".config/karabiner";
  # What Nix installs instead once a stage is on. Homebrew must not install a second one.
  seeds = lib.importJSON ../../packages/seeds.json;
  replaced =
    lib.optional stages.tailscaled ''brew "tailscale"''
    ++ lib.optionals stages.seedApps (
      [ ''tap "stablyai/orca"'' ]
      ++ lib.mapAttrsToList (name: seed: ''cask "${seed.cask or name}"'') seeds
    );
  remaining = lib.filter (line: !lib.any (entry: lib.hasPrefix entry line) replaced) (
    lib.splitString "\n" brewfile
  );
in
{
  system.activationScripts.homebrew.text = lib.mkBefore ''
    /usr/bin/sudo -u ${lib.escapeShellArg username} \
      ${pkgs.runtimeShell} ${../../../scripts/prepare-karabiner-link.sh} \
      ${lib.escapeShellArg "${homeDirectory}/.config"} ${lib.escapeShellArg "${checkout}/${karabiner}"} \
      ${pkgs.coreutils}/bin/ln
  '';

  homebrew = {
    enable = true;
    onActivation = {
      # A switch installs what is missing and nothing else. Upgrades stay in
      # `just update-homebrew`; undeclared packages are removed by hand after review,
      # because `brew bundle cleanup` also rewrites Homebrew's trust store.
      autoUpdate = false;
      upgrade = false;
      cleanup = "none";
    };
    extraConfig = lib.concatStringsSep "\n" remaining;
  };
}
