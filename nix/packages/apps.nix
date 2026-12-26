# Mac apps as the vendor ships them, pinned by apps.json: version, vendor URL,
# SHA-256, and the Apple team that must have signed the app. scripts/nix-bump.ts
# fills the first three from Homebrew's official cask API. The team is set by
# hand once, so a changed download that someone else signed does not build.
#
# The lock is an argument, so nix/packages/app-updates.nix can build a newer one with
# this file's checks.
#
# The unpacking follows brew-nix (MIT, see apps.LICENSE).
pkgs: lock:
let
  inherit (pkgs) lib;
  signedBy = import ./signed-by.nix;

  vendorApp =
    name: spec:
    assert lib.assertMsg (
      builtins.match "[A-Z0-9]{10}" spec.team != null
    ) "apps.json: ${name} needs a 10-character Apple team ID";
    pkgs.stdenvNoCC.mkDerivation {
      pname = name;
      inherit (spec) version;
      src = pkgs.fetchurl {
        name = "${name}-download";
        inherit (spec) url sha256;
      };
      nativeBuildInputs = with pkgs; [
        _7zz
        file
        makeWrapper
        undmg
        unzip
      ];
      unpackPhase = ''
        runHook preUnpack
        case "$(file --mime-type -b "$src")" in
          application/zip) unzip -q "$src" ;;
          # An installer package. Only its files are taken; its scripts never run.
          application/x-xar)
            /usr/sbin/pkgutil --expand-full "$src" package
            mv package/*/Payload payload
            ;;
          *)
            # undmg reads only HFS images; 7zz reads APFS but writes extended
            # attributes as extra files, which break the signature.
            if ! undmg "$src" 2> /dev/null; then
              7zz x -snld20 "$src" > /dev/null
              find . -name '*:com.apple.*' -delete
            fi
            ;;
        esac
        app="$(find . -maxdepth 3 -name ${lib.escapeShellArg spec.app} -type d -print -quit)"
        [ -n "$app" ] || { echo "${name}: the download has no ${spec.app}" >&2; exit 1; }
        runHook postUnpack
      '';
      installPhase = ''
        runHook preInstall
        mkdir -p $out/Applications
        cp -R "$app" $out/Applications/
        ${lib.concatStrings (
          lib.mapAttrsToList (bin: path: ''
            makeWrapper "$out/Applications/${spec.app}/${path}" "$out/bin/${bin}"
          '') (spec.bins or { })
        )}
        runHook postInstall
      '';
      # Any change to the bundle breaks the vendor's signature.
      dontFixup = true;
      doInstallCheck = true;
      installCheckPhase = ''
        ${signedBy spec.team ''"$out/Applications/${spec.app}"''}
        # The signature covers the app's own version. Without this, a lock could
        # call an old, vulnerable build of the vendor a new version.
        numbers() { tr -cs '0-9' '.' <<< "$1" | sed 's/^\.*//; s/\.*$/./'; }
        wanted="$(numbers ${lib.escapeShellArg spec.version})"
        matches=
        for key in CFBundleShortVersionString CFBundleVersion; do
          value="$(/usr/bin/plutil -extract "$key" raw -o - "$out/Applications/${spec.app}/Contents/Info.plist")" || continue
          echo "${name}: $key is $value"
          found="$(numbers "$value")"
          # Either may carry a build number that the other leaves out.
          case "$found" in *.*.) ;; *) continue ;; esac
          case "$wanted" in "$found"*) matches=1 ;; esac
          case "$found" in "$wanted"*) matches=1 ;; esac
        done
        [ -n "$matches" ] || { echo "${name}: the app is not version "${lib.escapeShellArg spec.version} >&2; exit 1; }
      '';
      meta.platforms = [ "aarch64-darwin" ];
    };
in
lib.mapAttrs vendorApp lock
