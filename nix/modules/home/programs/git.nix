{
  # ~/.config/git also holds local state, so only what is tracked is linked.
  dotfiles.links = {
    ".gitconfig" = ".gitconfig";
    ".commit_template" = ".commit_template";
    ".config/git/ignore" = ".config/git/ignore";
    ".config/git/1password" = ".config/git/1password";
  };
}
