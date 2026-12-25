# Links from $HOME into the dotfiles clone. They point at the clone, not at a
# copy in the Nix store, because Neovim, Karabiner, VS Code, and fish write to
# their own config files.
{
  config,
  dotfiles,
  lib,
  ...
}:
let
  # target below $HOME -> source below the clone
  links = {
    ".zshenv" = ".zshenv";
    ".zshrc" = ".zshrc";
    ".zprofile" = ".zprofile";
    ".gitconfig" = ".gitconfig";
    ".commit_template" = ".commit_template";
    # ~/.config/git, raycast, and homebrew also hold local state and tokens, so
    # only the tracked entries inside them are linked.
    ".config/git/ignore" = ".config/git/ignore";
    ".config/raycast/script-commands" = ".config/raycast/script-commands";
    ".config/homebrew/Brewfile" = ".config/homebrew/Brewfile";
    # Built by scripts/superwhisper-settings.sh. modes/ is copied by
    # scripts/superwhisper-modes.sh because the app cannot list a linked folder.
    "Documents/superwhisper/settings" = ".config/superwhisper/settings";
  }
  // lib.genAttrs (map (name: ".config/${name}") [
    "fish"
    "ghostty"
    "karabiner"
    "macos"
    "mise"
    "nvim"
    "sheldon"
    "starship.toml"
    "wezterm"
    "zsh"
  ]) lib.id
  // lib.listToAttrs (
    lib.mapCartesianProduct
      (
        { app, file }:
        lib.nameValuePair "Library/Application Support/${app}/User/${file}" ".vscode/${file}"
      )
      {
        app = [
          "Code"
          "Cursor"
        ];
        file = [
          "settings.json"
          "keybindings.json"
        ];
      }
  );

  linkTable = builtins.toFile "dotfiles-links.tsv" (
    lib.concatStrings (lib.mapAttrsToList (target: source: "${target}\t${source}\n") links)
  );
in
{
  home.file = lib.mapAttrs (_: source: {
    source = config.lib.file.mkOutOfStoreSymlink "${dotfiles.checkout}/${source}";
  }) links;

  # install.sh made the same links by hand, and Home Manager refuses to replace
  # a symlink it did not create. Hand over only links that already point into
  # the clone, and only when every target is safe, so a refused switch leaves
  # all links in place.
  home.activation.adoptInstallerLinks = lib.hm.dag.entryBefore [ "checkLinkTargets" ] ''
    adoptInstallerLinks() {
      local checkout=${lib.escapeShellArg dotfiles.checkout}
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
