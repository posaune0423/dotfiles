# `nix run .#<name>`; the justfile calls the same apps. They work on a Mac that
# has Nix and a clone but no `just` yet.
{
  perSystem =
    { lib, pkgs, ... }:
    let
      # A Mac has its own file in nix/hosts/darwin once its name matches one.
      # DOTFILES_HOST picks the file before the first switch sets that name.
      pickHost = ''
        host="''${DOTFILES_HOST:-$(/usr/sbin/scutil --get LocalHostName 2> /dev/null || true)}"
        if [ -z "$host" ] || [ ! -e "nix/hosts/darwin/$host.nix" ]; then
          if [ -n "''${DOTFILES_HOST:-}" ]; then
            echo "nix/hosts/darwin/$host.nix does not exist" >&2
            exit 1
          fi
          host=default
        fi
      '';
      driftScripts = lib.fileset.toSource {
        root = ../../scripts;
        fileset = lib.fileset.unions [
          ../../scripts/check-drift.ts
          ../../scripts/check-drift
        ];
      };
      coordinator = import ../modules/darwin/activation-coordinator-package.nix { inherit pkgs; };
      checkDrift = "${lib.getExe pkgs.bun} --config=/dev/null --no-env-file --no-install ${driftScripts}/check-drift.ts";
      prepareCursorLinks = "${lib.getExe pkgs.bun} --no-env-file --no-install ${../../scripts/prepare-cursor-links.ts}";
      app = description: text: {
        type = "app";
        program = lib.getExe (
          pkgs.writeShellApplication {
            name = "dotfiles";
            text = ''
              export NIX_CONFIG="experimental-features = nix-command flakes"
              ${text}
            '';
          }
        );
        meta = { inherit description; };
      };
    in
    {
      apps = {
        build = app "Build this Mac's environment into ./result and test it, without activating it" ''
          ${pickHost}
          echo "building the configuration nix/hosts/darwin/$host.nix" >&2
          exec /bin/sh scripts/build.sh "darwinConfigurations.$host.system" "$@"
        '';
        check-drift = app "Compare this Mac with the config; changes nothing" ''
          ${pickHost}
          exec ${checkDrift} --config "darwinConfigurations.$host" "$@"
        '';
        # The drift check stops when a value changed outside Nix would be lost
        # (--overwrite goes on).
        apply = app "Show the drift, then activate the tested ./result (asks for the sudo password)" ''
          ${pickHost}
          exec /bin/sh scripts/apply.sh ${checkDrift} --config "darwinConfigurations.$host" "$@"
        '';
        rollback = app "Return to the previous generation (asks for the sudo password)" ''
          exec sudo ${coordinator} rollback
        '';
        activation = app "Inspect or recover a macOS activation (asks for the sudo password)" ''
          if [ "''${1:-}" = prepare-migration ]; then
            if [ "$#" -ne 1 ] || [ ! -e ./result-checked ] || [ ! -x ./result/activation-coordinator ] ||
              [ "$(readlink -f ./result-checked)" != "$(readlink -f ./result)" ]; then
              echo "[fail] run just build before preparing activation migration" >&2
              exit 1
            fi
            build="$(readlink -f ./result-checked)"
            exec sudo "$build/activation-coordinator" prepare-migration "$build"
          fi
          exec sudo ${coordinator} "$@"
        '';
      }
      // lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux (
        import ./linux-apps.nix { inherit app checkDrift prepareCursorLinks; }
      );
    };
}
