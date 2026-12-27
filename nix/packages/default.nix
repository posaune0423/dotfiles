# Tools nixpkgs does not carry, carries only in an older major version, or
# ships too late for a same-day security fix. scripts/nix-bump.ts moves every
# one of them; its test fails when a package here has no lock it knows.
pkgs:
let
  inherit (pkgs) lib;

  npmCli = pkgs.callPackage ./npm-cli.nix { nodejs = pkgs.nodejs_26; };

  npmClis = lib.mapAttrs (name: spec: npmCli ({ inherit name; } // spec)) {
    aiand-cli = {
      package = "@aiand/cli";
      bins = [ "aiand" ];
    };
    # HashiCorp archived cdktf; nixpkgs only has the cdktn fork.
    cdktf-cli = {
      package = "cdktf-cli";
      bins = [ "cdktf" ];
    };
    cf = {
      package = "cf";
      bins = [
        "cf"
        "cloudflare"
      ];
    };
    codex = {
      package = "@openai/codex";
      bins = [ "codex" ];
    };
    dbml-renderer = {
      package = "@softwaretechnik/dbml-renderer";
      bins = [ "dbml-renderer" ];
    };
    dev3000 = {
      package = "dev3000";
      bins = [
        "dev3000"
        "d3k"
      ];
    };
    # nixpkgs' graph-cli is an unrelated CSV plotting tool.
    graph-cli = {
      package = "@graphprotocol/graph-cli";
      bins = [ "graph" ];
    };
    metaplex-cli = {
      package = "@metaplex-foundation/cli";
      bins = [ "mplx" ];
    };
    ntn = {
      package = "ntn";
      bins = [ "ntn" ];
      # What `install.cjs install` does: put this platform's binary in bin/.
      postInstall = ''
        install -m755 "$packageRoot/dist/ntn-darwin-arm64/ntn" "$packageRoot/bin/ntn"
      '';
    };
    openclaw = {
      package = "openclaw";
      bins = [ "openclaw" ];
      # Its postinstall prunes files inside this folder and removes the marker
      # that otherwise makes every start try to finish the installation.
      postInstall = ''
        node "$packageRoot/scripts/postinstall-bundled-plugins.mjs"
        [ ! -e "$packageRoot/.openclaw-lifecycle-pending" ]
      '';
    };
    opencli = {
      package = "@jackwener/opencli";
      bins = [ "opencli" ];
    };
    playwright-cli = {
      package = "@playwright/cli";
      bins = [ "playwright-cli" ];
    };
    portless = {
      package = "portless";
      bins = [ "portless" ];
    };
    # nixpkgs dropped serverless: v3 is unmaintained and v4 has no usable source.
    serverless = {
      package = "serverless";
      bins = [
        "serverless"
        "sls"
      ];
    };
    vercel = {
      package = "vercel";
      bins = [
        "vercel"
        "vc"
      ];
    };
    wrangler = {
      package = "wrangler";
      bins = [
        "wrangler"
        "wrangler2"
      ];
    };
  };

  # GitHub repositories built from source.
  sources = lib.importJSON ./sources.json;
  sourceOf = name: {
    pname = name;
    version = lib.removePrefix "v" sources.${name}.tag;
    src = pkgs.fetchFromGitHub {
      owner = dirOf sources.${name}.repo;
      repo = baseNameOf sources.${name}.repo;
      inherit (sources.${name}) tag hash;
    };
  };

  releaseBinary =
    name: spec:
    let
      version = lib.removePrefix "v" spec.tag;
      asset = lib.replaceStrings [ "{version}" ] [ version ] spec.asset;
    in
    pkgs.stdenvNoCC.mkDerivation {
      pname = name;
      inherit version;
      src = pkgs.fetchurl {
        url = "https://github.com/${spec.repo}/releases/download/${spec.tag}/${asset}";
        inherit (spec) sha256;
      };
      nativeBuildInputs = [
        pkgs.unzip
        pkgs.makeWrapper
      ];
      sourceRoot = ".";
      # The binaries carry the vendor's code signature; stripping breaks it.
      dontStrip = true;
      dontFixup = true;
      installPhase = ''
        mkdir -p $out/bin $out/libexec
        cp -R . $out/libexec/${name}
        ${lib.concatStrings (
          lib.mapAttrsToList (bin: path: ''
            chmod +x "$out/libexec/${name}/${path}"
            makeWrapper "$out/libexec/${name}/${path}" "$out/bin/${bin}"
          '') spec.bins
        )}
      '';
      meta.mainProgram = lib.head (lib.attrNames spec.bins);
    };
in
npmClis
// lib.mapAttrs releaseBinary (lib.importJSON ./releases.json)
// {
  # `manifest` is nixpkgs' own argument. If `just update` brings a nixpkgs
  # that renamed it, evaluation fails here, before anything is built.
  claude-code = pkgs.claude-code.override { manifest = lib.importJSON ./claude-code.json; };

  mysql-client = pkgs.callPackage ./mysql-client.nix { };

  # HashiCorp's own build. cache.nixos.org has none because of the licence, and
  # compiling it with its tests takes CI eight minutes.
  terraform =
    let
      lock = lib.importJSON ./terraform.json;
    in
    pkgs.stdenvNoCC.mkDerivation {
      pname = "terraform";
      inherit (lock) version;
      src = pkgs.fetchurl { inherit (lock) url sha256; };
      nativeBuildInputs = [ pkgs.unzip ];
      sourceRoot = ".";
      # Any change to the file breaks HashiCorp's code signature.
      dontFixup = true;
      installPhase = ''
        install -Dm755 terraform $out/bin/terraform
        ${import ./signed-by.nix "D38WU7D763" "$out/bin/terraform"}
      '';
      meta = {
        license = lib.licenses.bsl11;
        mainProgram = "terraform";
      };
    };

  # Apple Notes CLI from the antoniorodr/memo tap.
  memo = pkgs.python3Packages.buildPythonApplication {
    inherit (sourceOf "memo") pname version src;
    pyproject = true;
    build-system = [ pkgs.python3Packages.hatchling ];
    # nixpkgs is slightly behind both; memo only calls chardet.detect and never
    # imports urllib3.
    pythonRelaxDeps = [
      "chardet"
      "urllib3"
    ];
    dependencies = with pkgs.python3Packages; [
      chardet
      click
      html2text
      mistune
      urllib3
    ];
    makeWrapperArgs = [
      "--prefix"
      "PATH"
      ":"
      (lib.makeBinPath [ pkgs.fzf ])
    ];
    passthru.ciCache = true;
    meta.mainProgram = "memo";
  };

  screenresolution = pkgs.stdenv.mkDerivation {
    inherit (sourceOf "screenresolution") pname version src;
    makeFlags = [
      "CC=cc"
      "ARCH_FLAGS=" # the Makefile asks for i386 and x86_64
      "PREFIX=/"
      "DESTDIR=$(out)"
    ];
    installPhase = ''
      install -Dm755 screenresolution $out/bin/screenresolution
    '';
    passthru.ciCache = true;
    meta.mainProgram = "screenresolution";
  };
}
