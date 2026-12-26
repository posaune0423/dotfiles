# Homebrew installs only what .config/homebrew/Brewfile declares: App Store apps
# and what cannot come from nix/tools.nix or nix/apps.nix.
{ config, lib, ... }:
let
  brewfile = builtins.readFile ../../../.config/homebrew/Brewfile;
  # Once tailscaled runs from Nix, Homebrew must not install a second one.
  withoutTailscale = lib.concatStringsSep "\n" (
    lib.filter (line: !lib.hasPrefix ''brew "tailscale"'' line) (lib.splitString "\n" brewfile)
  );
in
{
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
    extraConfig = if config.dotfiles.stages.tailscaled then withoutTailscale else brewfile;
  };
}
