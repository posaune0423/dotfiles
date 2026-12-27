# Stable commands for shells and jobs that use the Nix profile's PATH.
pkgs:
map
  (
    name:
    pkgs.writeShellScriptBin name ''
      bin="$HOME/.local/bin"
      # The vendor installers may edit shell profiles if this entry is missing.
      case ":$PATH:" in
        *":$bin:"*) ;;
        *) export PATH="$PATH:$bin" ;;
      esac
      exec "$bin/${name}" "$@"
    ''
  )
  [
    "claude"
    "codex"
  ]
