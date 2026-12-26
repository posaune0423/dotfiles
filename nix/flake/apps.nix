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
        build = app "Build this Mac's configuration into ./result without activating it" ''
          nix build --impure --max-jobs 2 --cores 2 --out-link result \
            '.#darwinConfigurations.default.system' "$@"
          if [ -e /run/current-system ]; then
            nix store diff-closures /run/current-system ./result
          fi
        '';
        switch = app "Activate ./result (asks for the sudo password)" ''
          if [ ! -x ./result/activate ]; then
            echo "run the build app first" >&2
            exit 1
          fi
          sudo nix-env -p /nix/var/nix/profiles/system --set "$(readlink -f ./result)"
          sudo ./result/activate
        '';
        rollback = app "Return to the previous generation (asks for the sudo password)" ''
          sudo nix-env -p /nix/var/nix/profiles/system --rollback
          sudo /nix/var/nix/profiles/system/activate
        '';
        update = app "Move every flake input, or only the named ones, to its newest revision" ''
          nix flake update "$@"
        '';
      };
    };
}
