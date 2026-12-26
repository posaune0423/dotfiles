{
  imports = [
    ./pkgs.nix
    ./packages.nix
    ./hosts.nix
    ./apps.nix
    ./checks.nix
  ];

  systems = [ "aarch64-darwin" ];

  # `nix flake init -t github:posaune0423/dotfiles` in a project that used mise.
  flake.templates.default = {
    path = ../templates/project;
    description = "Project dev shell pinned by its own flake.lock";
  };
}
