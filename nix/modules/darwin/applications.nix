# nix-darwin copies apps with the Nix store's timestamp, 1 second after 1970.
# macOS can then miss an upgrade, compare the new app with the signature of the
# old one, and refuse to start it (nix-darwin issue 1842). This replaces that
# copy step until https://github.com/nix-darwin/nix-darwin/pull/1964 is in
# flake.lock. Then delete this file, copy-apps.sh, and scripts/verify_nix_apps.sh.
{
  config,
  lib,
  modulesPath,
  pkgs,
  ...
}:
let
  upstream = builtins.readFile "${modulesPath}/system/applications.nix";
in
{
  assertions = [
    {
      assertion = lib.hasInfix "--archive" upstream && !lib.hasInfix "--no-times" upstream;
      message = "nix-darwin changed how it copies apps. If it no longer keeps timestamps (PR 1964), delete nix/modules/darwin/applications.nix.";
    }
    {
      # Its copy step has the same fault, and mkForce below would drop it.
      assertion = !config.programs._1password-gui.enable;
      message = "programs._1password-gui does not work with nix/modules/darwin/applications.nix.";
    }
  ];

  # nix-darwin's permission check for this folder still runs before this step.
  system.activationScripts.applications.text = lib.mkForce ''
    echo "setting up /Applications/Nix Apps..." >&2
    PATH=${
      lib.makeBinPath [
        pkgs.coreutils
        pkgs.findutils
        pkgs.rsync
      ]
    } ${pkgs.runtimeShell} ${./copy-apps.sh} ${config.system.build.applications}/Applications '/Applications/Nix Apps'
  '';
}
