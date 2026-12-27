# Single entries of a preference that is a dictionary. nix-darwin writes a whole
# key, which would drop the other entries: here, every keyboard shortcut that is
# not listed.
{ config, lib, ... }:
let
  user = lib.escapeShellArg config.system.primaryUser;
  plist = value: lib.escapeShellArg (lib.generators.toPlist { escape = true; } value);
in
{
  options.dotfiles.defaultEntries = lib.mkOption {
    type = with lib.types; attrsOf (attrsOf (attrsOf anything));
    default = { };
    description = "Domain -> key -> entry -> value.";
  };

  config.system.activationScripts.postActivation.text = lib.concatStrings (
    lib.mapAttrsToListRecursiveCond (path: _: lib.length path < 3) (
      path: value:
      let
        name = i: lib.escapeShellArg (lib.elemAt path i);
      in
      ''
        launchctl asuser "$(id -u -- ${user})" sudo --user=${user} -- defaults write ${name 0} ${name 1} -dict-add ${name 2} ${plist value}
      ''
    ) config.dotfiles.defaultEntries
  );
}
