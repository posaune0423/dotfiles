# What Linux gets from nix/tools.nix. Each package says in its `meta.platforms`
# where it runs, and nix/packages takes that from the downloads it pins, so
# nothing is listed twice.
pkgs:
let
  inherit (pkgs) lib;
  tools = lib.partition (lib.meta.availableOn pkgs.stdenv.hostPlatform) (import ./tools.nix pkgs);
in
{
  # macOS brings zsh and less itself.
  available =
    tools.right
    ++ [
      pkgs.zsh
      pkgs.less
    ]
    ++ import ./modules/agent-launchers.nix pkgs;
  missing = map lib.getName tools.wrong;

  # Why each missing tool can never run on Linux. `nix flake check` fails when
  # this and `missing` differ, so a tool cannot disappear from Linux unnoticed.
  macOnly = {
    mas = "installs from the Mac App Store";
    memo = "reads Apple Notes";
    remindctl = "reads Apple Reminders";
    screenresolution = "sets the resolution through a macOS interface";
  };
}
