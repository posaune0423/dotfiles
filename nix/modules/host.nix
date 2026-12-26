# What differs between machines, each defined once. Every other module reads
# these values instead of naming an account, a home folder, or a machine.
{ config, lib, ... }:
let
  cfg = config.dotfiles;
in
{
  options.dotfiles = {
    username = lib.mkOption {
      type = lib.types.str;
      description = "Account that owns the links, settings, and login services.";
    };
    homeDirectory = lib.mkOption {
      type = lib.types.str;
      description = "Home folder of that account. Each system sets its usual place as the default.";
    };
    hostName = lib.mkOption {
      type = lib.types.nullOr lib.types.str;
      default = null;
      description = "Name of the machine. null keeps the name it has.";
    };
    checkout = lib.mkOption {
      type = lib.types.str;
      default = "${cfg.homeDirectory}/ghq/github.com/posaune0423/dotfiles";
      description = "Clone the dotfile links point into, so apps can keep editing their config.";
    };
  };
}
