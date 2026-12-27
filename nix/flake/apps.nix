# `nix run .#<name>`; the justfile calls the same apps. They work on a Mac that
# has Nix and a clone but no `just` yet.
{
  perSystem =
    { lib, pkgs, ... }:
    let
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
          # A Mac has its own file in nix/hosts/darwin once its name matches one.
          # DOTFILES_HOST picks the file before the first `apply` sets that name.
          host="''${DOTFILES_HOST:-$(/usr/sbin/scutil --get LocalHostName 2> /dev/null || true)}"
          if [ -z "$host" ] || [ ! -e "nix/hosts/darwin/$host.nix" ]; then
            if [ -n "''${DOTFILES_HOST:-}" ]; then
              echo "nix/hosts/darwin/$host.nix does not exist" >&2
              exit 1
            fi
            host=default
          fi
          echo "building the configuration nix/hosts/darwin/$host.nix" >&2
          exec /bin/sh scripts/build.sh "darwinConfigurations.$host.system" "$@"
        '';
        apply = app "Activate the tested ./result (asks for the sudo password)" ''
          exec /bin/sh scripts/apply.sh "$@"
        '';
        rollback = app "Return to the previous generation (asks for the sudo password)" ''
          sudo nix-env -p /nix/var/nix/profiles/system --rollback
          sudo /nix/var/nix/profiles/system/activate
        '';
      };
    };
}
