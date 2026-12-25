{
  description = "macOS configuration: CLI tools, dotfile links, defaults, and services";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixpkgs-unstable";
    nix-darwin = {
      url = "github:nix-darwin/nix-darwin/master";
      inputs.nixpkgs.follows = "nixpkgs";
    };
    home-manager = {
      url = "github:nix-community/home-manager/master";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs =
    {
      self,
      nixpkgs,
      nix-darwin,
      home-manager,
    }:
    let
      system = "aarch64-darwin";
      inherit (nixpkgs) lib;

      pkgs = import nixpkgs {
        inherit system;
        overlays = [ (final: _: { dotfiles = import ./nix/packages final; }) ];
        config = import ./nix/nixpkgs-config.nix lib;
      };

      mkDarwin =
        {
          username,
          stages ? { },
          modules ? [ ],
        }:
        nix-darwin.lib.darwinSystem {
          modules = [
            home-manager.darwinModules.home-manager
            ./nix/darwin
            {
              nixpkgs = { inherit pkgs; };
              system.configurationRevision = self.rev or self.dirtyRev or null;
              dotfiles = { inherit username stages; };
            }
          ]
          ++ modules;
        };

      # The macOS account name and machine-private services stay out of this
      # public repository. `just nix-build` evaluates with --impure, which lets
      # these reads work; pure evaluation can only build the `ci` systems.
      localUser =
        let
          user = builtins.getEnv "USER";
        in
        if user == "" || user == "root" then
          throw "evaluate this configuration as your own user with --impure (just nix-build)"
        else
          user;
      privateModule = /. + "${builtins.getEnv "HOME"}/.config/dotfiles-private/darwin.nix";
    in
    {
      darwinConfigurations = {
        # This Mac. Its stages are turned on one at a time (docs/nix-migration.md).
        default = mkDarwin {
          username = localUser;
          modules = lib.optional (builtins.pathExists privateModule) privateModule;
        };
        # The same systems with a placeholder account, for CI and pure evaluation.
        ci = mkDarwin { username = "runner"; };
        ci-all-stages = mkDarwin {
          username = "runner";
          stages = {
            openclaw = true;
            tailscaled = true;
            networkProfile = true;
          };
        };
      };

      packages.${system} = pkgs.dotfiles // {
        system = self.darwinConfigurations.ci.system;
        system-all-stages = self.darwinConfigurations.ci-all-stages.system;
      };

      devShells.${system}.default = pkgs.mkShellNoCC {
        packages = with pkgs; [
          bun
          fish
          jq
          just
          nixfmt
          shellcheck
          shfmt
          stylua
          taplo
        ];
      };

      # `nix flake init -t github:posaune0423/dotfiles` in a project that used mise.
      templates.default = {
        path = ./nix/template;
        description = "Project dev shell pinned by its own flake.lock";
      };

      formatter.${system} = pkgs.nixfmt-tree;
    };
}
