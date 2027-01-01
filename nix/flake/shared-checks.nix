# Checks that every system can run.
{
  inputs,
  lib,
  self,
  ...
}:
let
  linux = [
    "x86_64-linux"
    "aarch64-linux"
  ];
in
{
  perSystem =
    { config, pkgs, ... }:
    {
      checks = {
        ffmpeg-backports =
          let
            backports = import ./ffmpeg-backports.nix;
            verifiedRevision = "verified-fixture";
            unverifiedRevision = "unverified-fixture";
            existing = [ "existing.patch" ];
            addedPatchNames = [
              "CVE-2026-161862.patch"
              "CVE-2026-161863.patch"
              "CVE-2026-161864.patch"
              "CVE-2026-161865.patch"
              "CVE-2026-161866.patch"
              "ffmpeg-fate-seek-hls.patch"
            ];
            patchNames = map (patch: patch.name or (builtins.baseNameOf patch));
            fixture = version: {
              inherit version;
              drvPath = "fixture";
              patches = existing;
              overrideAttrs = update: update { patches = existing; };
            };
            evaluate =
              version: nixpkgsRev:
              backports.package {
                inherit nixpkgsRev;
                verifiedNixpkgsRevisions = [ verifiedRevision ];
                pkgs = {
                  ffmpeg = fixture version;
                  fetchurl = args: { inherit (args) name; };
                };
              };
            selected = pkgs.ffmpeg-patched;
            upstream = pkgs.ffmpeg;
            upstreamPatches = upstream.patches or [ ];
            selectedPatches = selected.patches or [ ];
            verified = builtins.elem (inputs.nixpkgs.rev or null) backports.verifiedNixpkgsRevisions;
            tools =
              if pkgs.stdenv.hostPlatform.isLinux then
                (import ../linux-tools.nix pkgs).available
              else
                import ../tools.nix pkgs;
          in
          assert patchNames (evaluate "9.0.2" unverifiedRevision).patches == existing ++ addedPatchNames;
          assert (evaluate "9.0.2" verifiedRevision).patches == existing;
          assert !(builtins.tryEval (evaluate "9.1" unverifiedRevision).drvPath).success;
          assert (evaluate "9.1" verifiedRevision).drvPath == (fixture "9.1").drvPath;
          assert lib.any (package: package.drvPath == selected.drvPath) tools;
          assert
            if verified then
              selected.drvPath == upstream.drvPath
            else
              selected.drvPath != upstream.drvPath
              && lib.take (builtins.length upstreamPatches) selectedPatches == upstreamPatches
              && patchNames (lib.drop (builtins.length upstreamPatches) selectedPatches) == addedPatchNames;
          pkgs.emptyFile;

        # The shared home modules must also evaluate for Linux, without a macOS path.
        # A Mac only evaluates this; CI builds it on Linux.
        shared-home =
          let
            inherit (self.homeConfigurations.example.config) dotfiles;
            macOnly = lib.filter (lib.hasPrefix "Library/") (lib.attrNames dotfiles.links);
            drvPaths = lib.concatMap (system: [
              self.packages.${system}.home.drvPath
              self.packages.${system}.nixos.drvPath
            ]) linux;
          in
          assert lib.assertMsg (macOnly == [ ]) "macOS paths in nix/modules/home: ${toString macOnly}";
          builtins.deepSeq drvPaths pkgs.emptyFile;

        home-app-management =
          let
            activation = self.darwinConfigurations.ci.config.home-manager.users.runner.home.activation;
            check = activation.checkAppManagementPermission.data or "";
          in
          assert lib.assertMsg (
            lib.hasInfix "check-app-management" check
            && !lib.any (token: lib.hasInfix token check) [
              "tccutil"
              "SystemPolicyAppBundles"
              ".DS_Store"
            ]
          ) "Home Manager's App Management check must use check-app-management without resetting TCC or writing .DS_Store.";
          pkgs.emptyFile;

        # Building a command also lints its script.
        commands = pkgs.writeText "commands" (
          lib.concatMapStringsSep "\n" (app: app.program) (lib.attrValues config.apps)
        );

        # A NixOS machine must not come with a password that this public repository names.
        nixos-accounts =
          let
            hasPassword =
              user:
              lib.any
                (
                  field:
                  !lib.elem (user.${field} or null) [
                    null
                    "!"
                  ]
                )
                [
                  "password"
                  "hashedPassword"
                  "hashedPasswordFile"
                  "initialPassword"
                  "initialHashedPassword"
                ];
            accounts = lib.attrNames (
              lib.filterAttrs (_: hasPassword) self.nixosConfigurations.example-nixos.config.users.users
            );
          in
          assert lib.assertMsg (accounts == [ ]) "accounts with a password: ${toString accounts}";
          pkgs.emptyFile;

        # Every tool that Linux lacks has its reason in nix/linux-tools.nix.
        linux-tools =
          let
            wrong = lib.filter (
              system:
              let
                tools = import ../linux-tools.nix self.legacyPackages.${system};
              in
              lib.naturalSort tools.missing != lib.attrNames tools.macOnly
            ) linux;
          in
          assert lib.assertMsg (
            wrong == [ ]
          ) "nix/linux-tools.nix: `macOnly` is not what is missing on ${toString wrong}";
          pkgs.emptyFile;
      };
    };
}
