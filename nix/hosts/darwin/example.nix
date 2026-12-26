# A second Mac that shares no name with the first one. `nix flake check` builds
# it, so a module that hard-codes an account or a home folder fails there.
{
  username = "example";
  homeDirectory = "/Volumes/Homes/someone";
  hostName = "example-mac";
}
