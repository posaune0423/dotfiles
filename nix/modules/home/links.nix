# Links from $HOME into the dotfiles clone. They point at the clone, not at a
# copy in the Nix store, because Neovim, Karabiner, VS Code, and fish write to
# their own config files.
{
  config,
  host,
  lib,
  ...
}:
let
  inherit (config.dotfiles) links;

  linkTable = builtins.toFile "dotfiles-links.tsv" (
    lib.concatStrings (lib.mapAttrsToList (target: source: "${target}\t${source}\n") links)
  );
in
{
  # Each file in programs/ adds its own entries.
  options.dotfiles.links = lib.mkOption {
    type = lib.types.attrsOf lib.types.str;
    default = { };
    description = "Path below $HOME -> path below the dotfiles clone.";
  };

  config.home.file = lib.mapAttrs (_: source: {
    source = config.lib.file.mkOutOfStoreSymlink "${host.checkout}/${source}";
  }) links;

  # install.sh made the same links by hand, and Home Manager refuses to replace
  # a symlink it did not create. Hand over only links that already point into
  # the clone, and only when every target is safe, so a refused switch leaves
  # all links in place.
  config.home.activation.adoptInstallerLinks = lib.hm.dag.entryBefore [ "checkLinkTargets" ] ''
    adoptInstallerLinks() {
      local checkout=${lib.escapeShellArg host.checkout}
      local target source path current
      local -a owned=()
      while IFS=$'\t' read -r target source; do
        path="$HOME/$target"
        if [[ -L "$path" ]]; then
          current="$(readlink "$path")"
          if [[ "$current" == "$checkout/$source" ]]; then
            owned+=("$path")
            continue
          elif [[ "$current" == ${builtins.storeDir}/*-home-manager-files/* ]]; then
            continue
          fi
        elif [[ ! -e "$path" ]]; then
          continue
        fi
        warnEcho "$path was not made by install.sh, so no link is replaced"
        return 0
      done < ${linkTable}
      if [[ ''${#owned[@]} -gt 0 ]]; then
        run rm $VERBOSE_ARG -- "''${owned[@]}"
      fi
    }
    adoptInstallerLinks
  '';
}
