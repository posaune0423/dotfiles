# A second Mac that shares no name with the first one. `nix flake check` builds
# it, so a module that hard-codes an account, a home folder, or the place of the
# clone fails there.
{
  username = "example";
  homeDirectory = "/Volumes/Homes/someone";
  hostName = "example-mac";
  modules = [ { dotfiles.checkout = "/Volumes/Homes/someone/src/my-dotfiles"; } ];
}
