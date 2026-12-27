# Applies new versions of the `user` apps in nix/apps.nix (docs/app-updates.md).
{
  config,
  host,
  lib,
  pkgs,
  ...
}:
let
  log = "${config.home.homeDirectory}/Library/Logs/dotfiles-apps.log";
in
lib.mkIf host.stages.appUpdates {
  home.packages = [ pkgs.dotfiles-apps ];
  launchd.agents.dotfiles-apps = {
    enable = true;
    config = {
      ProgramArguments = [
        (lib.getExe pkgs.dotfiles-apps)
        "apply"
      ];
      # At login, before most apps are open, and then twice an hour.
      RunAtLoad = true;
      StartInterval = 1800;
      ProcessType = "Background";
      LowPriorityIO = true;
      StandardOutPath = log;
      StandardErrorPath = log;
    };
  };
}
