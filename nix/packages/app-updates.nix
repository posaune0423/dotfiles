# One app from a lock outside the flake, with this version's recipe and checks.
# scripts/app-apply.ts builds this; only the lock comes from GitHub.
{
  nixpkgs,
  lock,
  name,
}:
let
  pkgs = import nixpkgs {
    system = "aarch64-darwin";
    config = { };
    overlays = [ (import ./7zz-overlay.nix) ];
  };
in
(import ./apps.nix pkgs (pkgs.lib.importJSON lock)).${name}
