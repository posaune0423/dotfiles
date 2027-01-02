# `dotfiles-apps`: scripts/app-apply.ts with everything it trusts baked in. The
# recipes, team IDs, and app list are store paths, so only a switch changes them.
{
  lib,
  bun,
  writeShellApplication,
  writeText,
  nixpkgs,
  names,
}:
let
  config = writeText "dotfiles-apps.json" (
    builtins.toJSON {
      inherit names;
      trusted = lib.importJSON ./apps.json;
      lockUrl = "https://raw.githubusercontent.com/posaune0423/dotfiles/main/nix/packages/apps.json";
    }
  );
  scripts = lib.fileset.toSource {
    root = ../../scripts;
    fileset = lib.fileset.unions [
      ../../scripts/app-apply.ts
      ../../scripts/app-update-check.ts
      ../../scripts/nix-bump.ts
    ];
  };
  recipes = lib.fileset.toSource {
    root = ./.;
    fileset = lib.fileset.unions [
      ./7zz-overlay.nix
      ./app-updates.nix
      ./apps.nix
      ./signed-by.nix
    ];
  };
in
writeShellApplication {
  name = "dotfiles-apps";
  text = ''
    export DOTFILES_APPS_CONFIG="''${DOTFILES_APPS_CONFIG:-${config}}"
    export DOTFILES_APPS_RECIPES=${recipes}/app-updates.nix
    export DOTFILES_APPS_NIXPKGS=${nixpkgs}
    export PATH="/nix/var/nix/profiles/default/bin:/run/current-system/sw/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    exec ${lib.getExe bun} --no-env-file --no-install ${scripts}/app-apply.ts "$@"
  '';
}
