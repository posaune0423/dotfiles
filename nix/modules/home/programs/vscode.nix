# VS Code and Cursor share one set of settings and rewrite it themselves.
{ lib, pkgs, ... }:
let
  appData = if pkgs.stdenv.hostPlatform.isDarwin then "Library/Application Support" else ".config";
in
{
  dotfiles.links = lib.listToAttrs (
    lib.mapCartesianProduct
      ({ app, file }: lib.nameValuePair "${appData}/${app}/User/${file}" ".vscode/${file}")
      {
        app = [
          "Code"
          "Cursor"
        ];
        file = [
          "settings.json"
          "keybindings.json"
        ];
      }
  );
}
