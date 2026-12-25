# One stable directory: scripts and services use /run/current-system/sw/bin
# instead of a path with a version in it.
{ pkgs, ... }:
let
  apps = import ../../apps.nix pkgs;
in
{
  environment.systemPackages = import ../../tools.nix pkgs ++ apps.nixpkgs ++ apps.vendor;
  fonts.packages = apps.fonts;
}
