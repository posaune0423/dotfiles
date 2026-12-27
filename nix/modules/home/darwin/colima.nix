{ lib, pkgs, ... }:
let
  plugins = {
    docker-compose = pkgs.docker-compose;
    docker-buildx = pkgs.docker-buildx;
  };
in
lib.mkIf (pkgs.stdenv.hostPlatform.system == "aarch64-darwin") {
  home.file = lib.mapAttrs' (
    name: package:
    lib.nameValuePair ".docker/cli-plugins/${name}" {
      source = "${package}/libexec/docker/cli-plugins/${name}";
    }
  ) plugins;

  home.activation.checkColimaPlugins = lib.hm.dag.entryBefore [ "checkLinkTargets" ] ''
    oldPluginFiles=
    if [ -n "''${oldGenPath:-}" ]; then
      oldPluginFiles="$(readlink -e "$oldGenPath/home-files")"
    fi
    ${pkgs.runtimeShell} ${../../../../scripts/colima-plugin-links.sh} check \
      "$oldPluginFiles" "$(readlink -e "$newGenPath/home-files")" || exit 1
  '';
}
