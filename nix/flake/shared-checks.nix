# Checks that every system can run.
{ lib, self, ... }:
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
            verifiedRevision = "verified-fixture";
            ffmpeg = {
              version = "9.1";
              drvPath = "fixture";
            };
            evaluate =
              nixpkgsRev:
              (import ./ffmpeg-backports.nix {
                inherit nixpkgsRev;
                verifiedNixpkgsRevisions = [ verifiedRevision ];
              } { } { inherit ffmpeg; }).ffmpeg.drvPath;
          in
          assert !(builtins.tryEval (evaluate "unverified-fixture")).success;
          assert evaluate verifiedRevision == ffmpeg.drvPath;
          builtins.seq pkgs.ffmpeg.drvPath pkgs.emptyFile;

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
