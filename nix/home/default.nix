# nix-darwin installs the tools; Home Manager owns the links and login agents.
{ dotfiles, ... }:
{
  imports = [
    ./links.nix
    ./openclaw.nix
  ];

  home = {
    inherit (dotfiles) username;
    homeDirectory = "/Users/${dotfiles.username}";
    stateVersion = "26.11";
  };
}
