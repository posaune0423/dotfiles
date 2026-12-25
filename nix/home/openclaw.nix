# OpenClaw gateway. Secrets stay in the env file that `openclaw gateway
# install` wrote; every user can read the Nix store, so only its path is here.
{
  config,
  dotfiles,
  lib,
  pkgs,
  ...
}:
let
  home = config.home.homeDirectory;
  gateway = pkgs.writeShellScript "openclaw-gateway" ''
    set -eu
    env_file="$HOME/.openclaw/service-env/ai.openclaw.gateway.env"
    if [ ! -r "$env_file" ]; then
      echo "openclaw: cannot read $env_file" >&2
      exit 78
    fi
    . "$env_file"
    # The env file puts mise's Node first; tools come from this system instead.
    export PATH="/run/current-system/sw/bin:/opt/homebrew/bin:/opt/homebrew/sbin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
    exec ${lib.getExe pkgs.nodejs_26} --max-old-space-size=12288 \
      ${pkgs.dotfiles.openclaw}/lib/node_modules/openclaw/dist/index.js gateway --port 18789
  '';
in
{
  launchd.agents.openclaw-gateway = lib.mkIf dotfiles.stages.openclaw {
    enable = true;
    config = {
      # OpenClaw's own label, so `openclaw gateway status` still finds it.
      Label = "ai.openclaw.gateway";
      ProgramArguments = [ "${gateway}" ];
      RunAtLoad = true;
      KeepAlive = true;
      ExitTimeOut = 330;
      ProcessType = "Interactive";
      ThrottleInterval = 10;
      Umask = 63;
      StandardInPath = "/dev/null";
      WorkingDirectory = "${home}/.openclaw";
      StandardOutPath = "${home}/Library/Logs/openclaw/gateway.log";
      StandardErrorPath = "${home}/Library/Logs/openclaw/gateway.log";
    };
  };
}
