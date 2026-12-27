# The part of the home folder that every system shares. The system module adds
# darwin/ or linux/ next to it. Nothing here may assume macOS; the
# `shared-home` check evaluates it for Linux.
{ host, lib, ... }:
{
  # One file per program in programs/.
  imports = [ ./links.nix ] ++ lib.filesystem.listFilesRecursive ./programs;

  home = {
    inherit (host) username homeDirectory;
    stateVersion = "26.11";
  };
}
