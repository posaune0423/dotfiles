# nix-darwin installs the tools; Home Manager owns the links and login agents.
{ host, lib, ... }:
{
  # One file per program in programs/.
  imports = [ ./links.nix ] ++ lib.filesystem.listFilesRecursive ./programs;

  home = {
    inherit (host) username;
    homeDirectory = "/Users/${host.username}";
    stateVersion = "26.11";
  };
}
