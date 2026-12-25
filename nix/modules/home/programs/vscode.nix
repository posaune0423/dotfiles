# VS Code and Cursor share one set of settings and rewrite it themselves.
{ lib, ... }:
{
  dotfiles.links = lib.listToAttrs (
    lib.mapCartesianProduct
      (
        { app, file }:
        lib.nameValuePair "Library/Application Support/${app}/User/${file}" ".vscode/${file}"
      )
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
