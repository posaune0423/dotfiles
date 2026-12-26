# A NixOS machine. `nixos` makes it one, and holds what only this machine knows:
# its disks and its hardware. CI builds it for both processors.
{
  system = "x86_64-linux";
  username = "example";
  homeDirectory = "/srv/homes/someone";
  hostName = "example-nixos";
  nixos = [
    {
      boot.loader.systemd-boot.enable = true;
      fileSystems."/" = {
        device = "/dev/disk/by-label/nixos";
        fsType = "ext4";
      };
      fileSystems."/boot" = {
        device = "/dev/disk/by-label/boot";
        fsType = "vfat";
      };
    }
  ];
}
