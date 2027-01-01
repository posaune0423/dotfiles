# Install the command only. Changing Search Privacy requires an explicit apply.
{
  host,
  lib,
  pkgs,
  ...
}:
let
  folders = [
    "orca"
    "ghq"
    "Library/Application Support/orca"
    "Library/Caches/opendive-work"
  ];
  helper = pkgs.runCommandCC "spotlight-privacy" { src = ../../darwin/spotlight; } ''
    mkdir -p "$out/bin"
    for name in test main; do
      "$CC" -Wall -Wextra -Werror -fobjc-arc -framework Foundation "$src/$name.m" -o "$name"
    done
    ./test
    mv main "$out/bin/spotlight-privacy"
  '';
in
{
  home.packages = [
    (pkgs.writeShellApplication {
      name = "dotfiles-spotlight";
      text = ''
        if [[ $# != 1 || ( $1 != check && $1 != apply ) ]]; then
          echo "usage: dotfiles-spotlight check|apply" >&2
          exit 2
        fi
        exec ${helper}/bin/spotlight-privacy "$1" ${lib.escapeShellArg host.homeDirectory} ${lib.escapeShellArgs folders}
      '';
    })
  ];
}
