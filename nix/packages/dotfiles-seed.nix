# `dotfiles-seed`: scripts/seed-apps.sh with the list and recipes of this version.
{
  lib,
  pkgs,
  writeShellApplication,
  writeText,
  nixpkgs,
}:
let
  seeds = import ./seeds.nix pkgs;
  list = writeText "seeds.tsv" (
    lib.concatStrings (
      lib.mapAttrsToList (
        name: seed: "${name}\t${seed.app}\t${seed.team}\t${lib.concatStringsSep "," seed.ids}\n"
      ) seeds
    )
  );
  rename = pkgs.runCommandCC "seed-rename" { } ''
    mkdir -p "$out/bin"
    "$CC" -Wall -Wextra -Werror ${../../scripts/seed-rename.c} -o "$out/bin/seed-rename"
  '';
  recipes = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./apps.nix
      ./seed.nix
      ./seeds.json
      ./seeds.nix
      ./signed-by.nix
    ];
  };
in
writeShellApplication {
  name = "dotfiles-seed";
  meta.platforms = [ "aarch64-darwin" ];
  bashOptions = [ ];
  text = ''
    export SEED_LIST="''${SEED_LIST:-${list}}"
    export SEED_RECIPE="''${SEED_RECIPE:-${recipes}/seed.nix}"
    export SEED_NIXPKGS=${nixpkgs}
    export SEED_RENAME=${rename}/bin/seed-rename
    export PATH="/nix/var/nix/profiles/default/bin:/run/current-system/sw/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    exec ${lib.getExe pkgs.bash} ${../../scripts/seed-apps.sh} "$@"
  '';
}
