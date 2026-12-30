# Every command line tool, for every system: a package that some system lacks
# says so in its `meta.platforms`. `pkgs.dotfiles` holds the packages from
# nix/packages; everything else comes from the nixpkgs revision in flake.lock.
pkgs: with pkgs; [
  # Files
  bat
  eza
  fd
  ripgrep
  yazi
  zoxide
  viu
  tree

  # Text and data
  jq
  sd
  choose
  cmark-gfm
  dotfiles.duckdb # nixpkgs is on 1.x, which cannot open files written by 2.x

  # Git
  git
  gh
  hub # `git open` in .gitconfig
  delta
  difftastic
  lazygit
  ghq
  tig
  git-filter-repo
  git-lfs
  gitleaks

  # System
  bottom
  procs
  dust
  gping
  tokei
  hyperfine
  dotfiles.screenresolution
  mas
  uutils-coreutils

  # Search and history
  fzf
  peco
  atuin

  # Shell and editor
  bash
  fish
  starship
  sheldon
  direnv
  neovim
  tmux
  zellij
  tealdeer
  comma

  # Development
  just
  watchexec
  dotenvx
  cmake
  lefthook
  usage
  protobuf
  pkgconf
  buf
  biome
  shfmt
  shellcheck
  stylua
  taplo
  act
  (if stdenv.hostPlatform.isDarwin then dotfiles.mise else mise) # switches Ruby, Node.js, and Python to the version that a project pins

  # Languages
  nodejs_26
  pnpm_10
  bun
  deno
  tsx
  turbo
  (python3.withPackages (ps: [ ps.pip ])) # 3.14; gsutil rejects newer Pythons
  (lib.lowPrio python315)
  uv
  rustup # Rust; toolchains live in ~/.rustup
  ruby_4_0
  go
  jdk27
  kotlin

  # Agents
  dotfiles.aiand-cli
  dotfiles.apm
  dotfiles.opencli
  dotfiles.playwright-cli
  dotfiles.higgsfield-cli
  ctx7

  # Cloud and infrastructure
  google-cloud-sdk
  awscli2
  dotfiles.terraform
  railway
  pscale
  dotfiles.cf
  dotfiles.wrangler
  cloudflared
  colima
  docker-client
  _1password-cli
  dotfiles.ntn
  dotfiles.portless

  # Databases
  postgresql_17 # server; reads the existing v17 data folder
  postgresql-client # psql and pg_dump 18, ahead of the ones above

  # Chains
  dotfiles.substreams
  dotfiles.dune-cli
  dotfiles.quicknode-cli

  # Media and documents
  ffmpeg-patched
  imagemagick
  resvg
  poppler-utils
  tesseract
  _7zz
  chromedriver

  # Network
  curl
  tor

  # Apple apps
  dotfiles.memo
  dotfiles.remindctl
]
# Only Apple Silicon runs this VM driver. Compose and Buildx belong in the
# Docker CLI plugin directory (modules/home/darwin/colima.nix).
++ lib.optionals (stdenv.hostPlatform.system == "aarch64-darwin") [
  krunkit
  (writeShellApplication {
    name = "colima-local";
    runtimeInputs = [ colima coreutils ];
    text = builtins.readFile ../scripts/colima-local.sh;
  })
]
