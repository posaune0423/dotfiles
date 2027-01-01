{ lib, modulesPath, ... }:
let
  upstream = builtins.readFile "${modulesPath}/users/default.nix";
  review = "nix-darwin changed its user permission check. Review the ensurePerms override before updating the pin.";
  check = ''
    ensurePerms() {
      local homeDirectory
      homeDirectory=$(dscl . -read /Users/nobody NFSHomeDirectory 2>/dev/null) || {
        printf >&2 '[fail] cannot %s user %s: could not read the Directory Services permission probe (dscl exit %s); aborting activation\n' "$2" "$1" "$?"
        exit 1
      }
      homeDirectory=''${homeDirectory#NFSHomeDirectory: }
      dscl . -change /Users/nobody NFSHomeDirectory "$homeDirectory" "$homeDirectory" 2>/dev/null || {
        printf >&2 '[fail] cannot %s user %s: could not write the same value in the Directory Services permission probe (dscl exit %s); aborting activation\n' "$2" "$1" "$?"
        exit 1
      }
    }
  '';
in
{
  # Replace only the rendered ensurePerms function. Keep the upstream callers,
  # module assertions, and user and group activation steps.
  options.system.checks.text = lib.mkOption {
    apply =
      text:
      let
        parts = lib.splitString "\nensurePerms() {\n" ("\n" + text);
        bodyAndRest = lib.splitString "\n}\n" (lib.last parts);
        bodyHash = builtins.hashString "sha256" (lib.head bodyAndRest);
      in
      assert lib.assertMsg (lib.hasInfix "tccutil reset SystemPolicySysAdminFiles" upstream) review;
      if builtins.length parts == 1 && !lib.hasInfix "SystemPolicySysAdminFiles" text then
        text
      else if
        builtins.length parts == 2
        && bodyHash == "9244f0a20fd3ef6bc22a9b67e8f969ebf1b24bf6840b6b9ab3559bec0e9ae308"
      then
        lib.removePrefix "\n" (
          lib.head parts + "\n" + check + lib.concatStringsSep "\n}\n" (lib.tail bodyAndRest)
        )
      else
        throw review;
  };
}
