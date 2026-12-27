# Every command line tool on this Mac. `pkgs.dotfiles` holds the packages from
# nix/packages; everything else comes from the nixpkgs revision in flake.lock.
pkgs: with pkgs; [
  # Files
  bat
  eza
  fd
  ripgrep
  yazi
  zoxide
  ranger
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
  git-remote-codecommit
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
  mcfly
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
  mise # only for work repositories that pin tools in .tool-versions or mise.toml

  # Languages
  nodejs_26
  node-gyp
  pnpm_10
  bun
  deno
  tsx
  turbo
  nodemon
  (python3.withPackages (ps: [ ps.pip ])) # 3.14; gsutil rejects newer Pythons
  (lib.lowPrio python315)
  uv
  rustup # Rust; toolchains live in ~/.rustup
  ruby_4_0
  go
  jdk27
  kotlin

  # Agents
  dotfiles.claude-code
  dotfiles.codex
  dotfiles.openclaw
  dotfiles.aiand-cli
  dotfiles.apm
  dotfiles.opencli
  dotfiles.playwright-cli
  dotfiles.higgsfield-cli
  ctx7

  # Cloud and infrastructure
  google-cloud-sdk
  google-cloud-sql-proxy
  awscli2
  aws-cdk-cli
  python3Packages.cfn-lint
  dotfiles.terraform
  dotfiles.cdktf-cli
  dotfiles.serverless
  railway
  supabase-cli
  pscale
  snowflake-cli
  dotfiles.cf
  dotfiles.wrangler
  dotfiles.vercel
  cloudflared
  colima
  docker-client
  _1password-cli
  dotfiles.ntn
  dotfiles.portless
  dotfiles.dev3000

  # Databases
  postgresql_17 # server; reads the existing v17 data folder
  postgresql-client # psql and pg_dump 18, ahead of the ones above
  dotfiles.mysql-client # nixpkgs is on 8.4, a lower series than the one in use
  dotfiles.dbml-renderer

  # Chains
  go-ethereum
  kubo
  dotfiles.graph-cli
  dotfiles.substreams
  dotfiles.metaplex-cli
  dotfiles.dune-cli
  dotfiles.quicknode-cli

  # Media and documents
  ffmpeg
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
