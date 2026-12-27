# Self-updating apps: placed in /Applications once, then left to their own updater
# (docs/seed-apps.md). A failure is reported and never stops the switch.
{
  host,
  lib,
  pkgs,
  ...
}:
let
  seeds = import ../../../packages/seeds.nix pkgs;
  # `code`, `cursor`, ... run the app that is there, also under its former name.
  commands = lib.concatMapAttrs (
    _: seed:
    lib.mapAttrs (
      name: path:
      pkgs.writeShellScriptBin name ''
        exec ${lib.getExe pkgs.bash} ${../../../../scripts/seed-apps.sh} run \
          ${lib.escapeShellArgs ([ seed.app (lib.concatStringsSep "," seed.ids) path ] ++ seed.formerly or [ ])} -- "$@"
      ''
    ) (seed.bins or { })
  ) seeds;
in
lib.mkIf host.stages.seedApps {
  home.packages = [ pkgs.dotfiles-seed ] ++ lib.attrValues commands;
  home.activation.seedApps = lib.hm.dag.entryAfter [ "writeBoundary" ] ''
    if [[ -v DRY_RUN ]]; then
      ${lib.getExe pkgs.dotfiles-seed} plan || true
    else
      ${lib.getExe pkgs.dotfiles-seed} place || echo "warning: run \`dotfiles-seed place\` again for the apps above" >&2
    fi
  '';
}
