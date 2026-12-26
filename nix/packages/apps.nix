# Mac apps as the vendor ships them, pinned by apps.json: version, vendor URL,
# SHA-256, and the Apple team that must have signed the app. scripts/nix-bump.ts
# fills the first three from Homebrew's official cask API. The team is set by
# hand once, so a changed download that someone else signed does not build.
#
# The unpacking follows brew-nix (MIT, see apps.LICENSE).
pkgs:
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
      installCheckPhase = signedBy spec.team ''"$out/Applications/${spec.app}"'';
      meta.platforms = [ "aarch64-darwin" ];
    };
in
lib.mapAttrs vendorApp (lib.importJSON ./apps.json)
