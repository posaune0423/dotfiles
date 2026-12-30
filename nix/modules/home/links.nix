# Links from $HOME into the dotfiles clone. They point at the clone, not at a
# copy in the Nix store, because Neovim, Karabiner, Cursor, and fish write to
# their own config files.
{
  config,
  host,
  lib,
  pkgs,
  ...
}:
let
  inherit (config.dotfiles) links previousLinkSources;

  tableText =
    entries: lib.concatStrings (lib.mapAttrsToList (target: source: "${target}\t${source}\n") entries);
  linkTable = builtins.toFile "dotfiles-links.tsv" (tableText links);
  previousTable = builtins.toFile "previous-link-sources.tsv" (tableText previousLinkSources);
in
{
  # Each file in programs/ adds its own entries.
  options.dotfiles = {
    links = lib.mkOption {
      type = lib.types.attrsOf lib.types.str;
      default = { };
      description = "Path below $HOME -> path below the dotfiles clone.";
    };
    previousLinkSources = lib.mkOption {
      type = lib.types.attrsOf lib.types.str;
      default = { };
      description = "Previous checkout source for a managed link whose source moved.";
    };
  };

  # `force` lets Home Manager replace direct links into the checkout, each in one
  # step. The check below runs first and refuses the switch when a target is
  # anything else, so no file is ever overwritten and a refused switch leaves
  # every link in place.
  config.home.file = lib.mapAttrs (_: source: {
    source = config.lib.file.mkOutOfStoreSymlink "${host.checkout}/${source}";
    force = true;
  }) links;

  config.home.activation.checkInstallerLinks = lib.hm.dag.entryBefore [ "checkLinkTargets" ] ''
    ${pkgs.runtimeShell} ${./check-links.sh} ${lib.escapeShellArg host.checkout} ${linkTable} ${previousTable} || exit 1
  '';
}
