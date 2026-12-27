# A machine with another account and a home outside /home, managed by Home Manager
# on a distribution that is not NixOS. CI builds it for both processors.
{
  system = "x86_64-linux";
  username = "example";
  homeDirectory = "/srv/homes/someone";
  hostName = "example-linux";
}
