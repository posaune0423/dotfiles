# Cursor writes to these files, so its links point into the checkout.
{ lib, pkgs, ... }:
let
  appData = if pkgs.stdenv.hostPlatform.isDarwin then "Library/Application Support" else ".config";
  links =
    directory:
    lib.genAttrs [ "${appData}/Cursor/User/settings.json" "${appData}/Cursor/User/keybindings.json" ] (
      target: "${directory}/${baseNameOf target}"
    );
in
{
  dotfiles.links = links ".config/cursor";
  # Adopt direct checkout links created before the shared files moved.
  dotfiles.previousLinkSources = links ".vscode";
}
