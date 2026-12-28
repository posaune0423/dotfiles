{ lib, pkgs, ... }:
let
  readlink = lib.getExe' pkgs.coreutils "readlink";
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
      oldPluginFiles="$("${readlink}" -e "$oldGenPath/home-files")" || oldPluginFiles=
    fi
    newPluginFiles="$("${readlink}" -e "$newGenPath/home-files")" || {
      printf 'Could not resolve Home Manager files: %s\n' "$newGenPath/home-files" >&2
      exit 1
    }
    ${pkgs.runtimeShell} ${../../../../scripts/colima-plugin-links.sh} check \
      "$oldPluginFiles" "$newPluginFiles" || exit 1
  '';
}
