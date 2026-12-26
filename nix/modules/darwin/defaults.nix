# macOS and Raycast preferences. Key repeat and Raycast come from the .conf
# files, which the status commands (scripts/macos-defaults.sh,
# scripts/raycast-defaults.sh) read too. Caps Lock to Control is Karabiner's.
{ lib, ... }:
let
  parse =
    file:
    map (line: lib.filter (field: lib.isString field && field != "") (builtins.split "[ \t]+" line)) (
      lib.filter (line: line != "" && !lib.hasPrefix "#" line) (
        lib.splitString "\n" (builtins.readFile file)
      )
    );

  typed =
    type: value:
    {
      int = lib.toInt value;
      bool =
        {
          "true" = true;
          "false" = false;
        }
        .${value};
      string = value;
    }
    .${type};

  setting =
    fields:
    let
      field = lib.elemAt fields;
    in
    {
      ${field 0}.${field 1} = typed (field 2) (field 3);
    };

  macos = parse ../../../.config/macos/defaults.conf;
  raycast = map (fields: [ "com.raycast.macos" ] ++ fields) (
    parse ../../../.config/raycast/defaults.conf
  );
in
{
  system.defaults = {
    NSGlobalDomain = {
      AppleInterfaceStyle = "Dark";
      # Tab moves between every control in a window, not only text fields.
      AppleKeyboardUIMode = 2;
      "com.apple.keyboard.fnState" = true;
      "com.apple.mouse.tapBehavior" = 1;
      # System Settings stops at 3.
      "com.apple.trackpad.scaling" = 8.5;
      AppleShowAllExtensions = true;
    };
    ".GlobalPreferences"."com.apple.mouse.scaling" = 1.5;

    trackpad = {
      Clicking = true;
      TrackpadRightClick = true;
      TrackpadThreeFingerDrag = false;
    };

    finder = {
      AppleShowAllFiles = true;
      ShowPathbar = true;
      ShowStatusBar = true;
      FXPreferredViewStyle = "clmv";
      NewWindowTarget = "Home";
    };

    # The icons in the Dock are not listed here, so a switch leaves them alone.
    dock = {
      autohide = true;
      magnification = true;
      tilesize = 36;
      largesize = 68;
      orientation = "right";
    };

    screencapture.type = "jpg";

    CustomUserPreferences = lib.foldl' lib.recursiveUpdate { } (map setting (macos ++ raycast));
  };
}
