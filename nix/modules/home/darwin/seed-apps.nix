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
        for app in ${lib.escapeShellArgs ([ seed.app ] ++ seed.formerly or [ ])}; do
          if [ -x "/Applications/$app/"${lib.escapeShellArg path} ]; then
            exec "/Applications/$app/"${lib.escapeShellArg path} "$@"
          fi
        done
        echo "${name}: ${seed.app} is not in /Applications" >&2
        exit 127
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
