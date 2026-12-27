# One seed, for scripts/seed-apps.sh. It is outside the system's closure: a Mac that
# has the app downloads nothing, and a dead link cannot break the build.
{ nixpkgs, name }:
let
  pkgs = import nixpkgs {
    system = "aarch64-darwin";
    config = { };
    overlays = [ ];
  };
in
(import ./apps.nix pkgs (import ./seeds.nix pkgs)).${name}
