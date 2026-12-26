# macOS and Raycast preferences. A setting has one place: key repeat and Raycast
# are in the .conf files, which scripts/macos-defaults.sh and
# scripts/raycast-defaults.sh read too, and everything else is here. What macOS
# lets no program set is in docs/manual-steps.md. Caps Lock to Control is Karabiner's.
{ config, lib, ... }:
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

  # Space with these modifier keys, in the form System Settings writes.
  disabledShortcut = modifiers: {
    enabled = false;
    value = {
      type = "standard";
      parameters = [
        32
        49
        modifiers
      ];
    };
  };

  # Keys without a nix-darwin option.
  custom = {
    NSGlobalDomain = {
      AppleLanguages = [
        "en-JP"
        "ja-JP"
      ];
      AppleLocale = "en_JP";
      # What apps search with for "Search with ...".
      NSPreferredWebServices.NSWebServicesProviderWebSearch = {
        NSDefaultDisplayName = "Google";
        NSProviderIdentifier = "com.google.www";
      };
      SLSMenuBarUseBlurredAppearance = true; # a background behind the menu bar
    };
    "com.apple.finder".FXPreferredGroupBy = "Date Added";
    # Other apps cannot read what is typed into Terminal.
    "com.apple.Terminal".SecureKeyboardEntry = true;
  };

  declaredTwice = lib.filter (
    fields:
    let
      field = lib.elemAt fields;
    in
    (config.system.defaults.${field 0} or { }).${field 1} or null != null
    || custom ? ${field 0}.${field 1}
  ) (macos ++ raycast);
in
{
  imports = [ ./default-entries.nix ];

  assertions = [
    {
      assertion = declaredTwice == [ ];
      message = "set both in a .conf file and in nix/modules/darwin/defaults.nix: ${
        lib.concatMapStringsSep ", " (fields: lib.elemAt fields 1) declaredTwice
      }";
    }
  ];

  # Command-Space and Option-Command-Space stay free: Raycast replaces Spotlight.
  dotfiles.defaultEntries."com.apple.symbolichotkeys".AppleSymbolicHotKeys = {
    "64" = disabledShortcut 1048576;
    "65" = disabledShortcut 1572864;
  };

  system.defaults = {
    NSGlobalDomain = {
      AppleInterfaceStyle = "Dark";
      AppleIconAppearanceTheme = "RegularDark";
      # Windows keep their own gray instead of a tint of the wallpaper.
      AppleReduceDesktopTinting = true;
      # Tab moves between every control in a window, not only text fields.
      AppleKeyboardUIMode = 2;
      "com.apple.keyboard.fnState" = true;
      "com.apple.mouse.tapBehavior" = 1;
      # System Settings stops at 3.
      "com.apple.trackpad.scaling" = 8.5;
      AppleShowAllExtensions = true;
      "com.apple.sound.beep.volume" = 0.8869205;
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
      ShowMountedServersOnDesktop = true;
      FXRemoveOldTrashItems = true; # after 30 days
    };

    # The icons in the Dock are not listed here, so a switch leaves them alone.
    dock = {
      autohide = true;
      magnification = true;
      tilesize = 36;
      largesize = 68;
      orientation = "right";
    };

    # Tiled windows touch each other and the edges of the screen.
    WindowManager.EnableTiledWindowMargins = false;

    screencapture.type = "jpg";

    CustomUserPreferences = lib.foldl' lib.recursiveUpdate custom (map setting (macos ++ raycast));
  };
}
