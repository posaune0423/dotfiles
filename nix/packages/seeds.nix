# seeds.json with the download of Google Chrome filled in. Google's public link has
# no version, so its hash would soon be wrong; nixpkgs pins Google's versioned file.
pkgs:
let
  inherit (pkgs) lib;
  fromNixpkgs = name: {
    inherit (pkgs.${name}) version;
    inherit (pkgs.${name}.src) url;
    sha256 = pkgs.${name}.src.outputHash;
  };
in
lib.mapAttrs (
  name: spec: spec // lib.optionalAttrs (spec.from or null == "nixpkgs") (fromNixpkgs name)
) (lib.importJSON ./seeds.json)
