# One stable directory: scripts and services use /run/current-system/sw/bin
# instead of a path with a version in it.
{ pkgs, ... }:
let
  apps = import ../../apps.nix pkgs;
  # Keep stable paths for ~/bin and jobs that inherited PATH before switching.
  agentLauncher =
    name:
    pkgs.writeShellScriptBin name ''
      bin="$HOME/.local/bin"
      # The vendor installers may edit shell profiles if this entry is missing.
      case ":$PATH:" in
        *":$bin:"*) ;;
        *) export PATH="$PATH:$bin" ;;
      esac
      exec "$bin/${name}" "$@"
    '';
in
{
  environment.systemPackages =
    import ../../tools.nix pkgs
    ++ apps.nixpkgs
    ++ apps.vendor
    ++ map agentLauncher [
      "claude"
      "codex"
    ];
  # Bash login shells use macOS path_helper. Do not take over the user's profile.
  environment.etc."paths.d/dotfiles".text = "/run/current-system/sw/bin\n";
  fonts.packages = apps.fonts;
}
