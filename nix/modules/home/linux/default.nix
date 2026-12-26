# What a home folder needs on a distribution that is not NixOS. There is no system
# module next to it, so the tools come with the home.
{ pkgs, ... }:
{
  home.packages = [
    # One environment, as on macOS: where two tools bring the same file, the
    # first one wins.
    (pkgs.buildEnv {
      name = "dotfiles-tools";
      paths = (import ../../../linux-tools.nix pkgs).available;
      pathsToLink = [
        "/bin"
        "/share"
      ];
      ignoreCollisions = true;
    })
    # Programs from Nix cannot read the locales of the distribution. The shells
    # set LOCALE_ARCHIVE to this one (.config/zsh, .config/fish).
    pkgs.glibcLocales
  ];
}
