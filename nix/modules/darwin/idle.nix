# What happens when nobody uses the Mac.
{ config, lib, ... }:
let
  user = lib.escapeShellArg config.system.primaryUser;
in
{
  # power.sleep.display runs systemsetup and hides its errors. pmset is the
  # documented way, and -a means on battery and on power.
  # The screen saver time is kept per machine, which nix-darwin has no option for.
  system.activationScripts.postActivation.text = ''
    /usr/bin/pmset -a displaysleep 30
    launchctl asuser "$(id -u -- ${user})" sudo --user=${user} -- defaults -currentHost write com.apple.screensaver idleTime -int 1200
  '';
}
