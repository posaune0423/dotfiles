# nix-darwin copies apps with the Nix store's timestamp, 1 second after 1970.
# macOS can then miss an upgrade, compare the new app with the signature of the
# old one, and refuse to start it (nix-darwin issue 1842). This replaces that
# copy step until https://github.com/nix-darwin/nix-darwin/pull/1964 is in
# flake.lock. Keep the permission checks below when replacing the copy step.
{
  config,
  lib,
  modulesPath,
  pkgs,
  ...
}:
let
  upstream = builtins.readFile "${modulesPath}/system/applications.nix";
  target = "/Applications/Nix Apps";
  openForWrite = pkgs.runCommandCC "check-app-write-access" { } ''
    mkdir -p "$out/bin"
    "$CC" -Wall -Wextra -Werror ${./check-app-write-access.c} -o "$out/bin/check-app-write-access"
  '';
  check = pkgs.writeShellScript "check-app-management" ''
    if [[ -L "$1" || ( -e "$1" && ( ! -d "$1" || ! -r "$1" || ! -x "$1" ) ) ]]; then
      printf >&2 '[fail] cannot inspect app directory, aborting activation: %s\n' "''${1##*/}"
      exit 1
    fi

    for bundle in "$1"/*.app; do
      [[ -d "$bundle" && ! -L "$bundle" ]] || continue
      if ! ${openForWrite}/bin/check-app-write-access "$bundle"; then
        printf >&2 '[fail] could not check write access for %s, aborting activation\n' "''${bundle##*/}"
        printf >&2 'If access was denied, check System Settings > Privacy & Security > App Management and retry.\n'
        exit 1
      fi
    done
  '';
  homeTarget = home: lib.escapeShellArg "${home.home.homeDirectory}/${home.targets.darwin.copyApps.directory}";
  checkedHome = home: home.targets.darwin.copyApps.enable && home.targets.darwin.copyApps.enableChecks;
in
{
  # Replace only the system application module, so other nix-darwin checks still run.
  disabledModules = [ "${modulesPath}/system/applications.nix" ];

  assertions = [
    {
      assertion = lib.hasInfix "--archive" upstream && !lib.hasInfix "--no-times" upstream;
      message = "nix-darwin changed how it copies apps. Review the copy override and keep the App Management checks.";
    }
    {
      # Its separate copy step also needs its own permission check.
      assertion = !config.programs._1password-gui.enable;
      message = "programs._1password-gui does not work with nix/modules/darwin/applications.nix.";
    }
  ];

  system.build.applications = pkgs.buildEnv {
    name = "system-applications";
    paths = config.environment.systemPackages;
    pathsToLink = [ "/Applications" ];
  };

  system.checks.text = lib.mkBefore ''
    ${check} ${lib.escapeShellArg target}
    ${lib.concatMapStringsSep "\n" (home: ''
      if [[ ! -L ${homeTarget home} ]]; then
        launchctl asuser "$(id -u ${lib.escapeShellArg home.home.username})" sudo -u ${lib.escapeShellArg home.home.username} --set-home ${check} ${homeTarget home}
      fi
    '') (lib.filter checkedHome (lib.attrValues config.home-manager.users))}
  '';

  # Match Home Manager's user context in the system check above. Keep this
  # check before Home Manager's own write boundary for standalone activation.
  home-manager.sharedModules = [
    (
      { config, lib, ... }:
      lib.mkIf (checkedHome config) {
        home.activation.checkAppManagementPermission = lib.mkForce (
          lib.hm.dag.entryBefore [ "writeBoundary" "copyApps" ] ''
            if [[ ! -L ${homeTarget config} ]]; then
              run ${check} ${homeTarget config}
            fi
          ''
        );
      }
    )
  ];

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
