{
  # ~/.config/git also holds local state, so only the tracked file is linked.
  dotfiles.links = {
    ".gitconfig" = ".gitconfig";
    ".commit_template" = ".commit_template";
    ".config/git/ignore" = ".config/git/ignore";
  };
}
