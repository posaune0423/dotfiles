{
  imports = [
    ./pkgs.nix
    ./packages.nix
    ./hosts.nix
    ./linux.nix
    ./apps.nix
    ./checks.nix
    ./shared-checks.nix
  ];

  systems = [
    "aarch64-darwin"
    "x86_64-linux"
    "aarch64-linux"
  ];

  # `nix flake init -t github:posaune0423/dotfiles` in a project that used mise.
  flake.templates.default = {
    path = ../templates/project;
    description = "Project dev shell pinned by its own flake.lock";
  };
}
