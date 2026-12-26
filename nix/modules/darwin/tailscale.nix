{ config, ... }:
{
  services.tailscale.enable = config.dotfiles.stages.tailscaled;
}
