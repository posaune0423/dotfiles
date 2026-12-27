# Build one npm CLI from nix/packages/npm/<name>/package-lock.json.
#
# All tarballs come in one download step (npm-tarballs.mjs), each checked against
# its integrity hash in the lock. tarballs.json next to the lock has the hash of the
# whole folder for each system; scripts/nix-bump.ts writes both, so a new version needs no nixpkgs
# update. One derivation per tarball took CI half an hour. Install
# scripts never run: they are the usual way a compromised package executes
# code, and this Mac builds without the Nix sandbox. A package that needs one
# step from its script declares that step in `postInstall`.
{
  lib,
  stdenvNoCC,
  importNpmLock,
  cacert,
  makeWrapper,
  autoPatchelfHook,
  stdenv,
  nodejs,
}:
{
  name,
  package,
  bins,
  nodejs' ? nodejs,
  postInstall ? "",
}:
let
  npmRoot = ./npm + "/${name}";
  lock = lib.importJSON (npmRoot + "/package-lock.json");
  inherit (stdenvNoCC.hostPlatform) node isLinux;

  accepts = allowed: value: allowed == null || lib.elem value allowed || lib.elem "any" allowed;
  isForeign =
    module:
    !(
      accepts (module.os or null) node.platform
      && accepts (module.cpu or null) node.arch
      && accepts (module.libc or null) "glibc"
    );
  # Prebuilt binaries for other platforms stay in the lock but npm skips them;
  # a stub saves downloading them.
  stub = builtins.toFile "foreign-platform-package" "";

  tarballs = stdenvNoCC.mkDerivation {
    # Nix looks up a fixed-output path by name and hash alone. With the lock's own
    # hash in the name, a lock that changed without tarballs.json cannot reuse the
    # old download; it fails instead.
    name = "${name}-tarballs-${
      lib.substring 0 16 (builtins.hashFile "sha256" (npmRoot + "/package-lock.json"))
    }";
    outputHashMode = "recursive";
    outputHash = (lib.importJSON (npmRoot + "/tarballs.json")).${stdenvNoCC.hostPlatform.system};
    nativeBuildInputs = [ nodejs' ];
    env.NODE_EXTRA_CA_CERTS = "${cacert}/etc/ssl/certs/ca-bundle.crt";
    buildCommand = ''
      node ${./npm-tarballs.mjs} ${npmRoot + "/package-lock.json"} $out ${node.platform} ${node.arch}
    '';
  };
  # The file name that npm-tarballs.mjs gives a package.
  fileOf =
    module:
    lib.replaceStrings [ "+" "/" ] [ "-" "_" ] (
      lib.removeSuffix "==" (lib.removePrefix "sha512-" module.integrity)
    )
    + ".tgz";

  # The files are JavaScript and binaries that carry a vendor signature. Nothing
  # in them is stripped or relinked, and looking for build paths starts one
  # process per executable.
  noFixup = {
    dontStrip = true;
    dontPatchELF = true;
    noAuditTmpdir = true;
  };

  modules = importNpmLock.buildNodeModules {
    inherit npmRoot;
    nodejs = nodejs';
    derivationArgs = {
      pname = "${name}-node-modules";
      npmDeps = importNpmLock {
        inherit npmRoot;
        packageSourceOverrides = lib.mapAttrs (
          _: module: if isForeign module then stub else "${tarballs}/${fileOf module}"
        ) (lib.filterAttrs (_: module: module ? resolved) lock.packages);
      };
      npmRebuildFlags = [ "--ignore-scripts" ];
      npmFlags = [ "--legacy-peer-deps" ];
    }
    // noFixup;
  };
in
stdenvNoCC.mkDerivation (
  noFixup
  // {
    pname = name;
    version = lock.packages."node_modules/${package}".version;
    dontUnpack = true;
    nativeBuildInputs = [
      makeWrapper
      nodejs'
    ]
    ++ lib.optional isLinux autoPatchelfHook;
    # Prebuilt binaries inside the packages look for the C library of a usual
    # distribution, which NixOS does not have. A binary that needs a library no
    # package here brings stays as it is. null leaves the macOS build unchanged.
    buildInputs = lib.optional isLinux stdenv.cc.cc.lib;
    autoPatchelfIgnoreMissingDeps = if isLinux then [ "*" ] else null;
    installPhase = ''
      runHook preInstall
      mkdir -p $out/bin $out/lib
      cp -R ${modules}/node_modules $out/lib/node_modules
      chmod -R u+w $out/lib/node_modules
      # npm's own note. It names every tarball, which would keep them all installed.
      rm -f $out/lib/node_modules/.package-lock.json
      packageRoot="$out/lib/node_modules/${package}"
      ${postInstall}
      ${lib.concatMapStrings (bin: ''
        target="$out/lib/node_modules/.bin/${bin}"
        [ -e "$target" ] || { echo "${name}: no executable named ${bin}" >&2; exit 1; }
        target="$(readlink -f "$target")"
        # Name Node directly instead of putting it on PATH: a command that the CLI
        # starts in a work repository must still find the Node that repository pins.
        case "$(head -c 2 "$target")" in
          '#!') makeWrapper ${lib.getExe nodejs'} "$out/bin/${bin}" --add-flags "$target" ;;
          *) makeWrapper "$target" "$out/bin/${bin}" ;;
        esac
      '') bins}
      runHook postInstall
    '';
    passthru = {
      inherit modules tarballs;
      # Kept between CI runs (scripts/ci-nix-cache.sh).
      ciCache =
        lib.match "\\(?(MIT|Apache-2\\.0|ISC|MPL-2\\.0)( OR .*)?"
          lock.packages."node_modules/${package}".license or "" != null;
    };
    meta = {
      platforms = lib.platforms.all;
      mainProgram = lib.head bins;
    };
  }
)
