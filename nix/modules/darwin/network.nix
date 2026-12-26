# Applies .config/macos/network/profiles/<active-profile>.conf at boot. macOS
# has no sysctl.conf, so a root daemon runs sysctl once.
{ config, lib, ... }:
let
  networkDir = ../../../.config/macos/network;
  settings =
    file:
    lib.filter (line: line != "" && !lib.hasPrefix "#" line) (
      map lib.trim (lib.splitString "\n" (builtins.readFile file))
    );
  profile = lib.head (settings (networkDir + "/active-profile"));
in
{
  config = lib.mkIf config.dotfiles.stages.networkProfile {
    launchd.daemons.dotfiles-network-profile.serviceConfig = {
      ProgramArguments = [ "/usr/sbin/sysctl" ] ++ settings (networkDir + "/profiles/${profile}.conf");
      RunAtLoad = true;
    };
  };
}
