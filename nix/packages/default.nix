# Tools nixpkgs does not carry, carries only in an older major version, or
# ships too late for a same-day security fix. scripts/nix-bump.ts moves every
# one of them; its test fails when a package here has no lock it knows.
pkgs:
let
  inherit (pkgs) lib;
  inherit (pkgs.stdenv.hostPlatform)
    system
    node
    isDarwin
    isLinux
    ;

  npmCli = pkgs.callPackage ./npm-cli.nix { nodejs = pkgs.nodejs_26; };

  npmClis = lib.mapAttrs (name: spec: npmCli ({ inherit name; } // spec)) {
    aiand-cli = {
      package = "@aiand/cli";
      bins = [ "aiand" ];
    };
    cf = {
      package = "cf";
      bins = [
        "cf"
        "cloudflare"
      ];
    };
    ntn = {
      package = "ntn";
      bins = [ "ntn" ];
      # What `install.cjs install` does: put this platform's binary in bin/.
      postInstall = ''
        install -m755 "$packageRoot/dist/ntn-${node.platform}-${node.arch}/ntn" "$packageRoot/bin/ntn"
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

  releases = lib.importJSON ./releases.json;

  # `systems` has what the publisher offers and this repository pins. A system
  # that is not in it cannot use the tool.
  releaseBinary =
    name: spec:
    let
      version = lib.removePrefix "v" spec.tag;
      inherit (spec.systems.${system} or (throw "${name} has no download for ${system}")) target sha256;
      fill = lib.replaceStrings [ "{version}" "{target}" ] [ version target ];
    in
    pkgs.stdenvNoCC.mkDerivation {
      pname = name;
      inherit version;
      src = pkgs.fetchurl {
        url = "https://github.com/${spec.repo}/releases/download/${spec.tag}/${fill spec.asset}";
        inherit sha256;
      };
      nativeBuildInputs = [
        pkgs.unzip
        pkgs.makeWrapper
      ]
      ++ lib.optional isLinux pkgs.autoPatchelfHook;
      buildInputs = lib.optionals isLinux [
        pkgs.stdenv.cc.cc.lib
        pkgs.zlib
      ];
      sourceRoot = ".";
      # On macOS the binaries carry the vendor's code signature, and stripping or
      # patching breaks it. On Linux they need the C library from Nix.
      dontStrip = true;
      dontFixup = isDarwin;
      installPhase = ''
        mkdir -p $out/bin $out/libexec
        cp -R . $out/libexec/${name}
        ${lib.concatStrings (
          lib.mapAttrsToList (bin: path: ''
            chmod +x "$out/libexec/${name}/${fill path}"
            makeWrapper "$out/libexec/${name}/${fill path}" "$out/bin/${bin}"
          '') spec.bins
        )}
      '';
      meta = {
        mainProgram = lib.head (lib.attrNames spec.bins);
        platforms = lib.attrNames spec.systems;
      };
    };
in
npmClis
// lib.mapAttrs releaseBinary releases
// {
  # jdx's own build. The one in nixpkgs cannot speak TLS 1.3, which the server
  # behind its signature checks requires, so it installs no Ruby.
  mise = (releaseBinary "mise" releases.mise).overrideAttrs {
    # Without a wrapper: mise acts on the name it is called by, and links its
    # shims to its own path. The archive's fish file is left out on purpose; it
    # would activate mise in every fish.
    installPhase = ''
      install -Dm755 mise/bin/mise $out/bin/mise
      ${import ./signed-by.nix "4993Y37DX6" "$out/bin/mise"}
      install -Dm644 mise/man/man1/mise.1 $out/share/man/man1/mise.1
      mkdir -p $out/lib/mise
      touch $out/lib/mise/.disable-self-update
      export HOME=$TMPDIR
      for shell in bash fish zsh; do
        $out/bin/mise completion $shell > mise.$shell
      done
      install -Dm644 mise.bash $out/share/bash-completion/completions/mise.bash
      install -Dm644 mise.fish $out/share/fish/vendor_completions.d/mise.fish
      install -Dm644 mise.zsh $out/share/zsh/site-functions/_mise
    '';
  };

  # HashiCorp's own build. cache.nixos.org has none because of the licence, and
  # compiling it with its tests takes CI eight minutes.
  terraform =
    let
      lock = lib.importJSON ./terraform.json;
    in
    pkgs.stdenvNoCC.mkDerivation {
      pname = "terraform";
      inherit (lock) version;
      src = pkgs.fetchurl (lock.systems.${system} or (throw "terraform has no download for ${system}"));
      nativeBuildInputs = [ pkgs.unzip ];
      sourceRoot = ".";
      # Any change to the file breaks HashiCorp's code signature.
      dontFixup = true;
      installPhase = ''
        install -Dm755 terraform $out/bin/terraform
      ''
      + lib.optionalString isDarwin ''
        ${import ./signed-by.nix "D38WU7D763" "$out/bin/terraform"}
      '';
      meta = {
        license = lib.licenses.bsl11;
        platforms = lib.attrNames lock.systems;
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
    meta = {
      mainProgram = "memo";
      platforms = lib.platforms.darwin;
    };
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
    meta = {
      mainProgram = "screenresolution";
      platforms = lib.platforms.darwin;
    };
  };
}
