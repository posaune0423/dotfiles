# What scripts/check-drift.ts compares this Mac with, as data. Only evaluated:
#   nix eval --impure --json '.#darwinConfigurations.default' --apply 'import ./nix/drift.nix { revision = null; }'
{
  # Commit of the running system. The system records its commit, so without this
  # every commit, also one to a document, would look like a different system.
  revision,
}:
host:
let
  inherit (host) config;
  home = config.home-manager.users.${config.dotfiles.username};
  text = builtins.unsafeDiscardStringContext;
  labels = services: map (name: services.${name}.serviceConfig.Label) (builtins.attrNames services);
  sameCommit = host.extendModules {
    modules = [ ({ lib, ... }: { system.configurationRevision = lib.mkForce revision; }) ];
  };
in
{
  inherit (config.dotfiles) checkout;
  system = text sameCommit.system.outPath;
  macos = {
    activation = text config.system.activationScripts.script.text;
    brewfile = text config.homebrew.brewfile;
    agents =
      labels config.launchd.agents
      ++ labels config.launchd.daemons
      ++ labels config.launchd.user.agents
      ++ map (name: home.launchd.agents.${name}.config.Label) (
        builtins.filter (name: home.launchd.agents.${name}.enable) (builtins.attrNames home.launchd.agents)
      );
  };
}
