# What scripts/check-drift.ts compares a Linux machine with. `host` is one of
# homeConfigurations or nixosConfigurations. macOS has drift.nix.
host: {
  inherit (host.dotfiles or host.config.dotfiles) checkout hostName;
  system =
    builtins.unsafeDiscardStringContext
      (host.activationPackage or host.config.system.build.toplevel).outPath;
}
