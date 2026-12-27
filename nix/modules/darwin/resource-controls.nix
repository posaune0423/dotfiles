{
  config,
  lib,
  pkgs,
  ...
}:
let
  inherit (lib) mkEnableOption mkIf mkMerge mkOption types;
  cfg = config.dotfiles.resourceControls;
  output = cfg.generated;
  chrome = cfg.chromeMemorySaver;
  resourceScripts = lib.fileset.toSource {
    root = ../../../scripts;
    fileset = lib.fileset.unions [
      ../../../scripts/chrome-memory-saver.ts
      ../../../scripts/macos-generated.ts
      ../../../scripts/macos-private-access.ts
    ];
  };
  generated = pkgs.writeShellApplication {
    name = "dotfiles-generated";
    text = ''
      exec ${lib.getExe pkgs.bun} --no-env-file --no-install ${resourceScripts}/macos-generated.ts \
        ${lib.escapeShellArg (builtins.toJSON {
          home = config.dotfiles.homeDirectory;
          directory = output.directoryName;
          inherit (output) maxBytes retentionDays;
          delete = output.allowDeletion;
        })} "$@"
    '';
  };
  chromeProfile = pkgs.writeShellApplication {
    name = "dotfiles-chrome-memory-saver";
    text = ''
      exec ${lib.getExe pkgs.bun} --no-env-file --no-install ${resourceScripts}/chrome-memory-saver.ts \
        ${lib.escapeShellArg chrome.mode} "$@"
    '';
  };
  scheduled = pkgs.writeShellApplication {
    name = "dotfiles-generated-scheduled";
    text = ''
      status=0
      output=$(${lib.getExe generated} ${if output.allowDeletion then "prune" else "report"} 2>&1) || status=$?
      while IFS= read -r line; do
        /usr/bin/logger -t dotfiles-generated -- "dotfiles-generated: $line"
      done <<< "$output"
      exit "$status"
    '';
  };
in
{
  options.dotfiles.resourceControls = {
    generated = {
      enable = mkEnableOption "the dedicated build and bundle output directory";
      directoryName = mkOption {
        type = types.strMatching "dotfiles-generated(-[a-z0-9]+)*";
        default = "dotfiles-generated";
        description = "Directory name under the user's Library/Caches for new generated outputs.";
      };
      maxBytes = mkOption {
        type = types.ints.between 1 9007199254740991;
        default = 1073741824;
        description = "Target size of managed bundles in logical bytes.";
      };
      retentionDays = mkOption {
        type = types.ints.between 1 36500;
        default = 14;
        description = "Minimum age of a managed bundle before it can be considered under size pressure.";
      };
      schedule = mkEnableOption "daily generated-bundle checks in the user session";
      allowDeletion = mkEnableOption "pruning eligible bundles when the configured size is exceeded";
    };
    chromeMemorySaver.mode = mkOption {
      type = types.nullOr (types.enum [
        "enabled"
        "disabled"
      ]);
      default = null;
      description = "Value for the Chrome configuration profile generator; null leaves it unavailable.";
    };
  };

  config = mkMerge [
    {
      assertions = [
        {
          assertion = (!output.schedule && !output.allowDeletion) || output.enable;
          message = "Generated-output scheduling and deletion require resourceControls.generated.enable.";
        }
      ];
    }
    (mkIf output.enable {
      home-manager.users.${config.dotfiles.username}.home.packages = [ generated ];
    })
    (mkIf output.schedule {
      home-manager.users.${config.dotfiles.username}.launchd.agents.dotfiles-generated = {
        enable = true;
        config = {
          ProgramArguments = [ (lib.getExe scheduled) ];
          StartCalendarInterval = {
            Hour = 4;
            Minute = 30;
          };
          ProcessType = "Background";
          LowPriorityIO = true;
        };
      };
    })
    (mkIf (chrome.mode != null) {
      home-manager.users.${config.dotfiles.username}.home.packages = [ chromeProfile ];
    })
  ];
}
