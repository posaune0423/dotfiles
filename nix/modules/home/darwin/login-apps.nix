# Run each app once when its agent is loaded in a graphical login session.
{ host, lib, ... }:
let
  script = ../../../../scripts/open-login-app.sh;
in
lib.mkIf host.stages.loginApps {
  launchd.agents = lib.listToAttrs (
    map (
      app:
      lib.nameValuePair "open-at-login-${app}" {
        enable = true;
        config = {
          ProgramArguments = [
            "/bin/sh"
            "${script}"
            app
          ];
          LimitLoadToSessionType = "Aqua";
          RunAtLoad = true;
        };
      }
    ) (import ../../../login-apps.nix)
  );
}
