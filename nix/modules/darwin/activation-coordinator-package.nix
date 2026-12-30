{ pkgs }:
pkgs.writeShellScript "dotfiles-activation-coordinator" ''
  exec ${pkgs.python3}/bin/python3 -I ${./activation-coordinator.py} \
    ${pkgs.nix}/bin/nix-env ${pkgs.nix}/bin/nix-store "$@"
''
