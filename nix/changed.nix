# The tools and apps that differ between two commits of this repository.
# scripts/ci-changed.sh reads `names`; CI on a Mac builds `environment`.
{
  checkout,
  head,
  base ? null, # null: everything counts as changed
}:
let
  flake = rev: builtins.getFlake "git+file://${checkout}?shallow=1&rev=${rev}";
  packagesOf =
    flake:
    flake.darwinConfigurations.ci.config.environment.systemPackages
    # Also what is defined in nix/packages but not installed yet.
    ++ builtins.attrValues (
      removeAttrs flake.packages.aarch64-darwin [
        "system"
        "system-all-stages"
      ]
    );

  inherit (flake head) darwinConfigurations;
  inherit (darwinConfigurations.ci) pkgs;
  inherit (pkgs) lib;

  before = if base == null then [ ] else map (package: package.drvPath) (packagesOf (flake base));
  changed = lib.filter (package: !lib.elem package.drvPath before) (
    lib.unique (packagesOf (flake head))
  );
in
{
  names = lib.unique (map (package: package.name) changed);

  # The same folders as in a built system, so scripts/verify_nix_build.sh works on it.
  environment = pkgs.linkFarm "changed-packages" {
    sw = pkgs.buildEnv {
      name = "changed-tools";
      paths = changed;
      pathsToLink = [ "/bin" ];
      ignoreCollisions = true;
    };
    Applications =
      pkgs.buildEnv {
        name = "changed-apps";
        paths = changed;
        pathsToLink = [ "/Applications" ];
      }
      + "/Applications";
  };
}
