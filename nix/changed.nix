# The tools and apps that differ between two commits of this repository.
# scripts/ci-changed.sh reads `names`; CI builds `environment` on that system.
{
  checkout,
  head,
  base ? null, # null: everything counts as changed
  system ? "aarch64-darwin",
}:
let
  flake = rev: builtins.getFlake "git+file://${checkout}?shallow=1&rev=${rev}";
  packagesOf =
    flake:
    (
      if isDarwin then
        flake.darwinConfigurations.ci.config.environment.systemPackages
      else
        (import (flake + "/nix/linux-tools.nix") flake.legacyPackages.${system}).available
    )
    # Also what is defined in nix/packages but not installed yet.
    ++ builtins.attrValues (
      removeAttrs flake.packages.${system} [
        "system"
        "system-all-stages"
        "home"
        "nixos"
        "nixos-test"
      ]
    );

  isDarwin = system == "aarch64-darwin";
  pkgs = (flake head).legacyPackages.${system};
  inherit (pkgs) lib;

  before = if base == null then [ ] else map (package: package.drvPath) (packagesOf (flake base));
  changed = lib.filter (package: !lib.elem package.drvPath before) (
    lib.unique (packagesOf (flake head))
  );
in
{
  names = lib.unique (map (package: package.name) changed);

  # The same folders as in a built system, so scripts/verify_nix_build.sh works on it.
  environment = pkgs.linkFarm "changed-packages" (
    {
      sw = pkgs.buildEnv {
        name = "changed-tools";
        paths = changed;
        pathsToLink = [ "/bin" ];
        ignoreCollisions = true;
      };
    }
    // lib.optionalAttrs isDarwin {
      Applications =
        pkgs.buildEnv {
          name = "changed-apps";
          paths = changed;
          pathsToLink = [ "/Applications" ];
        }
        + "/Applications";
    }
  );
}
