{
  config,
  lib,
  modulesPath,
  pkgs,
  ...
}:
let
  coordinator = import ./activation-coordinator-package.nix { inherit pkgs; };
  scripts = config.system.activationScripts;
  upstreamScript =
    (import (modulesPath + "/system/activation-scripts.nix") { inherit config lib pkgs; })
    .config.system.activationScripts.script.text;
  upstreamLaunchd =
    (import (modulesPath + "/system/launchd.nix") { inherit config lib pkgs; })
    .config.system.activationScripts.launchd.text;
  review = "nix-darwin changed its activation or launchd scripts. Review the generation coordinator before updating the pin.";
  label = "org.nixos.activate-system.plist";
  installed = "/Library/LaunchDaemons/${label}";
  originalJob = ''
    if ! diff '${config.system.build.launchd}${installed}' '${installed}' &> /dev/null; then
      if test -f '${installed}'; then
        echo "reloading service $(basename ${label} .plist)" >&2
        launchctl unload '${installed}' || true
      else
        echo "creating service $(basename ${label} .plist)" >&2
      fi
      if test -L '${installed}'; then
        rm '${installed}'
      fi
      cp -f '${config.system.build.launchd}${installed}' '${installed}'
      launchctl load -w '${installed}'
    fi
  '';
  splitOnce =
    delimiter: input:
    let
      parts = lib.splitString (builtins.unsafeDiscardStringContext delimiter) input;
    in
    assert lib.assertMsg (builtins.length parts == 2) review;
    parts;
  pinnedScripts = {
    "system/activation-scripts.nix" =
      "3bcb677e67915dbebd855bd6e50f1e5de14d7e6b7b684bb71b5a84bd10e8e4f6";
    "services/activate-system/default.nix" =
      "1103463790f5fb5e85486fe5227b8fd7a41fe744eacba9506d8241f4ca998c97";
    "system/launchd.nix" = "be508b695b7107e414147c5a859dd8b6e377c104acc01f8161cf0915c24771d9";
  };
  publishMarker = "# Make this configuration the current configuration.";
in
{
  config = {
    system.activationScripts.launchd.text = lib.mkForce (
      lib.concatStrings (splitOnce originalJob upstreamLaunchd)
    );

    system.activationScripts.script.text = lib.mkForce (
      let
        body = splitOnce "\n${scripts.preActivation.text}\n\n${scripts.checks.text}\n" upstreamScript;
        tail = splitOnce publishMarker (builtins.elemAt body 1);
        publish = publishMarker + builtins.elemAt tail 1;
      in
      builtins.head body
      + ''
        case "''${1:-}" in
          --dotfiles-check|--dotfiles-apply|--dotfiles-boot)
            ${coordinator} check-lease "''${2:-}" ;;
          *)
            printf >&2 '[fail] use just apply or just rollback to coordinate system activation\n'
            exit 2 ;;
        esac

        dotfilesActivationMode="$1"
        shift 2
        ${scripts.checks.text}
        if [[ "$dotfilesActivationMode" == --dotfiles-check ]]; then
          exit 0
        fi
        if [[ "$dotfilesActivationMode" == --dotfiles-boot ]]; then
          ${scripts.etc.text}
          ${scripts.keyboard.text}
          ${publish}
          exit 0
        fi

        ${scripts.preActivation.text}
      ''
      + builtins.head tail
      + publish
    );
    assertions = [
      {
        assertion = lib.all (
          name: builtins.hashFile "sha256" "${modulesPath}/${name}" == pinnedScripts.${name}
        ) (builtins.attrNames pinnedScripts);
        message = review;
      }
      {
        assertion = config.system.profile == "/nix/var/nix/profiles/system";
        message = "The generation coordinator requires the standard nix-darwin system profile.";
      }
    ];

    # The boot entry always reads the committed profile under the same lock as apply.
    launchd.daemons.activate-system.script = lib.mkForce "";
    launchd.daemons.activate-system.command = lib.mkForce "/var/db/dotfiles-activation/boot-controller boot";
    launchd.daemons.activate-system.serviceConfig.StandardErrorPath =
      "/var/db/dotfiles-activation/boot.log";

    system.systemBuilderCommands = ''
      ln -s ${coordinator} "$out/activation-coordinator"
    '';
  };
}
