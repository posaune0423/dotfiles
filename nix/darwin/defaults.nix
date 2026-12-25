# macOS and Raycast preferences. The .conf files stay the source, so the status
# commands (scripts/macos-defaults.sh, scripts/raycast-defaults.sh) and this
# configuration cannot disagree.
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

  macos = parse ../../.config/macos/defaults.conf;
  raycast = map (fields: [ "com.raycast.macos" ] ++ fields) (
    parse ../../.config/raycast/defaults.conf
  );
in
{
  system.defaults.CustomUserPreferences = lib.foldl' lib.recursiveUpdate { } (
    map setting (macos ++ raycast)
  );
}
