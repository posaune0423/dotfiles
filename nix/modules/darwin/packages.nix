# One stable directory: scripts and services use /run/current-system/sw/bin
# instead of a path with a version in it.
{ pkgs, ... }:
let
  apps = import ../../apps.nix pkgs;
in
{
  environment.systemPackages =
    import ../../tools.nix pkgs ++ apps.nixpkgs ++ apps.vendor ++ import ../agent-launchers.nix pkgs;
  # Bash login shells use macOS path_helper. Do not take over the user's profile.
  environment.etc."paths.d/dotfiles".text = "/run/current-system/sw/bin\n";
  fonts.packages = apps.fonts;
}
