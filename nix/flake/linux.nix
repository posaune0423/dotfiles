# Linux machines, one file each in nix/hosts/linux. A file with `nixos` is a NixOS
# machine; any other is a home folder on some distribution.
{
  inputs,
  lib,
  withSystem,
  ...
}:
let
  account = import ./local-account.nix;

  machine =
    {
      system ? builtins.currentSystem or (throw "name the `system`, or evaluate with --impure"),
      username ? null,
      homeDirectory ? null,
      hostName ? null,
      home ? [ ],
      nixos ? null,
    }:
    {
      inherit system home nixos;
      private = lib.optionals (username == null) (
        account.privateModule (if nixos == null then "home.nix" else "nixos.nix")
      );
      values = {
        username = if username == null then account.user else username;
      }
      // lib.filterAttrs (_: value: value != null) { inherit homeDirectory hostName; };
    };

  mkHome =
    file:
    let
      this = machine file;
      host = lib.evalModules {
        modules = [
          ../modules/host.nix
          { dotfiles = this.values; }
          (
            { config, ... }:
            {
              dotfiles.homeDirectory = lib.mkDefault "/home/${config.dotfiles.username}";
            }
          )
        ];
      };
    in
    withSystem this.system (
      { pkgs, ... }:
      inputs.home-manager.lib.homeManagerConfiguration {
        inherit pkgs;
        modules = [
          ../modules/home
          ../modules/home/linux
        ]
        ++ this.home
        ++ this.private;
        extraSpecialArgs.host = host.config.dotfiles;
      }
      // {
        inherit (host.config) dotfiles; # for ../drift-linux.nix
      }
    );

  mkNixos =
    file:
    let
      this = machine file;
    in
    inputs.nixpkgs.lib.nixosSystem {
      modules = [
        inputs.home-manager.nixosModules.home-manager
        ../modules/nixos
        {
          nixpkgs.pkgs = withSystem this.system ({ pkgs, ... }: pkgs);
          dotfiles = this.values;
          home-manager.users.${this.values.username}.imports = this.home;
        }
      ]
      ++ this.nixos
      ++ this.private;
    };

  files = lib.mapAttrs' (
    name: _: lib.nameValuePair (lib.removeSuffix ".nix" name) (import (../hosts/linux + "/${name}"))
  ) (builtins.readDir ../hosts/linux);
in
{
  flake = {
    homeConfigurations = lib.mapAttrs (_: mkHome) (lib.filterAttrs (_: file: !file ? nixos) files);
    nixosConfigurations = lib.mapAttrs (_: mkNixos) (lib.filterAttrs (_: file: file ? nixos) files);
  };

  # The examples for the processor that builds, so CI needs no machine of its own.
  perSystem =
    {
      lib,
      pkgs,
      system,
      ...
    }:
    {
      packages = lib.mkIf pkgs.stdenv.hostPlatform.isLinux {
        home = (mkHome (files.example // { inherit system; })).activationPackage;
        nixos = (mkNixos (files.example-nixos // { inherit system; })).config.system.build.toplevel;
        nixos-test = pkgs.callPackage ../tests/nixos.nix {
          homeManager = inputs.home-manager.nixosModules.home-manager;
        };
      };
    };
}
