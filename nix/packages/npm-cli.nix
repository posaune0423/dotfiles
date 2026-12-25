# Build one npm CLI from nix/packages/npm/<name>/package-lock.json.
#
# Every tarball is fetched by the integrity hash in the lock, so a new version
# needs only a new lock (scripts/nix-bump.ts), not a nixpkgs update. Install
# scripts never run: they are the usual way a compromised package executes
# code, and this Mac builds without the Nix sandbox. A package that needs one
# step from its script declares that step in `postInstall`.
{
  lib,
  stdenvNoCC,
  importNpmLock,
  makeWrapper,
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
  inherit (stdenvNoCC.hostPlatform) node;

  accepts = allowed: value: allowed == null || lib.elem value allowed || lib.elem "any" allowed;
  isForeign =
    module: !(accepts (module.os or null) node.platform && accepts (module.cpu or null) node.arch);
  # Prebuilt binaries for other platforms stay in the lock but npm skips them;
  # a stub saves downloading them.
  stub = builtins.toFile "foreign-platform-package" "";

  modules = importNpmLock.buildNodeModules {
    inherit npmRoot;
    nodejs = nodejs';
    derivationArgs = {
      pname = "${name}-node-modules";
      npmDeps = importNpmLock {
        inherit npmRoot;
        packageSourceOverrides = lib.mapAttrs (_: _: stub) (
          lib.filterAttrs (_: module: isForeign module) lock.packages
        );
      };
      npmRebuildFlags = [ "--ignore-scripts" ];
      npmFlags = [ "--legacy-peer-deps" ];
    };
  };
in
stdenvNoCC.mkDerivation {
  pname = name;
  version = lock.packages."node_modules/${package}".version;
  dontUnpack = true;
  nativeBuildInputs = [
    makeWrapper
    nodejs'
  ];
  installPhase = ''
    runHook preInstall
    mkdir -p $out/bin $out/lib
    cp -R ${modules}/node_modules $out/lib/node_modules
    chmod -R u+w $out/lib/node_modules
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
  passthru = { inherit modules; };
  meta.mainProgram = lib.head bins;
}
