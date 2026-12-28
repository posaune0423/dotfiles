# The same commands as on a Mac. On NixOS they build and activate the system, on
# any other distribution the home folder of the user who runs them.
{ app, checkDrift, prepareCursorLinks }:
let
  pickHost = ''
    host="''${DOTFILES_HOST:-$(uname -n)}"
    host="''${host%%.*}"
    nixos=false
    if [ -e /etc/NIXOS ]; then nixos=true; fi
    if [ ! -e "nix/hosts/linux/$host.nix" ]; then
      if $nixos || [ -n "''${DOTFILES_HOST:-}" ]; then
        echo "nix/hosts/linux/$host.nix does not exist (docs/new-linux.md)" >&2
        exit 1
      fi
      host=default
    fi
    # shellcheck disable=SC2034 # not every command uses both
    if $nixos; then
      output="nixosConfigurations.$host"
      profile=/nix/var/nix/profiles/system
    else
      output="homeConfigurations.$host"
      # Home Manager uses the second place when a multi-user Nix made it.
      profile="''${XDG_STATE_HOME:-$HOME/.local/state}/nix/profiles/home-manager"
      if [ ! -e "$profile" ] && [ -e "/nix/var/nix/profiles/per-user/$USER/home-manager" ]; then
        profile="/nix/var/nix/profiles/per-user/$USER/home-manager"
      fi
    fi
  '';
in
{
  build = app "Build this machine's environment into ./result and test it, without activating it" ''
    ${pickHost}
    echo "building the configuration nix/hosts/linux/$host.nix" >&2
    if $nixos; then
      output="$output.config.system.build.toplevel"
    else
      output="$output.activationPackage"
    fi
    export DOTFILES_PROFILE="$profile"
    exec /bin/sh scripts/build.sh "$output" "$@"
  '';
  check-drift = app "Compare this machine with the config; changes nothing" ''
    ${pickHost}
    exec ${checkDrift} --config "$output" --profile "$profile" "$@"
  '';
  # Nothing here overwrites a setting, so there is no drift to stop for. A file
  # in the place of a link stops the activation before it changes anything.
  apply = app "Activate the tested ./result (on NixOS it asks for the sudo password)" ''
    exec /bin/sh scripts/apply.sh
  '';
  rollback = app "Return to the previous generation (on NixOS it asks for the sudo password)" ''
    ${pickHost}
    ${prepareCursorLinks} --profile "$profile"
    if $nixos; then
      sudo nix-env -p "$profile" --rollback
      sudo "$profile/bin/switch-to-configuration" switch
    else
      nix-env -p "$profile" --rollback
      # The profile already points at the older generation; this keeps
      # the activation from recording it as a new one.
      "$profile/activate" --driver-version 1
    fi
  '';
}
