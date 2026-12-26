# Links and login agents of programs that exist only on macOS, one file each.
{ lib, ... }:
{
  imports = lib.filter (file: baseNameOf file != "default.nix") (
    lib.filesystem.listFilesRecursive ./.
  );
}
