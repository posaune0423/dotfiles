#!/bin/sh
# Invoked by the release entry or the Windows installer with verified pins.
set -eu

REPOSITORY="${DOTFILES_REPOSITORY:-https://github.com/posaune0423/dotfiles.git}"
AGENTS_REPOSITORY="${DOTFILES_AGENTS_REPOSITORY:-https://github.com/posaune0423/dotagents.git}"
CLONE="$HOME/ghq/github.com/posaune0423/dotfiles"
AGENTS="$HOME/ghq/github.com/posaune0423/dotagents"

# The same as in .github/actions/install-nix. The installer checks the hash of
# what it downloads itself.
NIX_VERSION=2.34.6
NIX_SHA256=bf6d12da4aeaae38ab509dc736df648597bcdee051046ea76d3d53d5b18fa54a
HOMEBREW_VERSION=7.0.22
HOMEBREW_SHA256=0c3529197e5e62c636ccb5522251a81488adbeaedf533726a2ef6f8f982c7d00
HOMEBREW_SIGNER=927JGANW46

fail() {
  echo "[fail] $*" >&2
  exit 1
}
has() { command -v "$1" > /dev/null 2>&1; }
exists() { [ -e "$1" ] || [ -L "$1" ]; }

checksum() {
  if has sha256sum; then result="$(sha256sum "$1")"; else result="$(shasum -a 256 "$1")"; fi
  printf '%s\n' "${result%% *}"
}

need_sudo() {
  if ! sudo -n true 2> /dev/null; then
    [ -t 0 ] || fail "administrator permission required; run setup from a terminal"
    sudo -v
  fi
}

# download <url> <sha256> <file>: the file exists only when the hash is right.
download() {
  curl -qfsSL --proto '=https' --proto-redir '=https' --retry 3 "$1" -o "$3.unchecked"
  actual="$(checksum "$3.unchecked")"
  [ "$actual" = "$2" ] || fail "$1 has the hash ${actual%% *}, not $2"
  mv "$3.unchecked" "$3"
}

step() {
  begin="$(date +%s)"
  name="$1"
  shift
  echo "==> $name"
  "$@"
  echo "[time] $name: $(($(date +%s) - begin)) seconds"
}

find_nix() {
  for profile in /nix/var/nix/profiles/default/etc/profile.d/nix-daemon.sh "$HOME/.nix-profile/etc/profile.d/nix.sh"; do
    if ! has nix && [ -e "$profile" ]; then
      set +u
      # shellcheck source=/dev/null
      . "$profile"
      set -u
    fi
  done
  has nix
}

# The packages that the steps below need, from the distribution's own signed source.
missing_packages() {
  has curl || echo curl
  has git || echo git
  has xz || { if has apt-get; then echo xz-utils; else echo xz; fi; }
}
install_packages() {
  # shellcheck disable=SC2086 # a list of names
  if has apt-get; then
    need_sudo
    sudo apt-get update -qq
    sudo apt-get install -y -qq ca-certificates $1
  elif has dnf; then
    need_sudo
    sudo dnf install -y $1
  elif has pacman; then
    need_sudo
    sudo pacman -S --needed --noconfirm $1
  elif has zypper; then
    need_sudo
    sudo zypper --non-interactive install $1
  else
    fail "install these first: $1"
  fi
}

install_command_line_tools() {
  xcode-select --install || true
  echo "Press Install in the window that opened. This continues when it is done."
  until xcode-select -p > /dev/null 2>&1; do sleep 10; done
}

install_nix() {
  download "https://releases.nixos.org/nix/nix-$NIX_VERSION/install" "$NIX_SHA256" "$WORK/install-nix"
  # Without systemd, as in a container, nothing could start the daemon.
  if [ "$SYSTEM" = Darwin ] || [ -d /run/systemd/system ]; then mode=--daemon; else mode=--no-daemon; fi
  if [ "$mode" = --daemon ] || [ ! -w /nix ]; then need_sudo; fi
  sh "$WORK/install-nix" "$mode" --yes > "$WORK/install-nix.log" 2>&1 < /dev/null || {
    cat "$WORK/install-nix.log" >&2
    fail "Nix was not installed"
  }
  find_nix || fail "Nix is installed, but this shell does not find it. Open a new terminal and run this again."
}

install_homebrew() {
  pkg="$WORK/Homebrew.pkg"
  download "https://github.com/Homebrew/brew/releases/download/$HOMEBREW_VERSION/Homebrew.pkg" "$HOMEBREW_SHA256" "$pkg"
  pkgutil --check-signature "$pkg" | grep -q "Developer ID Installer: .*($HOMEBREW_SIGNER)" || fail "Homebrew.pkg is not signed by $HOMEBREW_SIGNER"
  need_sudo
  sudo installer -pkg "$pkg" -target /
}

safe_git() {
  GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 git --no-optional-locks \
    -c core.fsmonitor=false -c core.hooksPath=/dev/null -c core.autocrlf=false -c credential.helper= "$@"
}

check_clone() {
  directory="$1"
  wanted="$2"
  expected_tree="$3"
  [ -d "$directory/.git" ] && [ ! -L "$directory/.git" ] && [ ! -L "$directory" ] && has git ||
    fail "cannot verify the existing checkout at $directory; kept it as-is"
  actual_revision="$(safe_git -C "$directory" rev-parse --verify 'HEAD^{commit}')" ||
    fail "cannot read the revision at $directory; kept it as-is"
  if [ "$actual_revision" != "$wanted" ]; then
    printf '[fail] %s is at %s; this release requires %s. The existing checkout was left as-is.\n' \
      "$directory" "$actual_revision" "$wanted" >&2
    if [ "$directory" = "$CLONE" ]; then
      release_url="https://github.com/posaune0423/dotfiles/releases/download/setup-$actual_revision"
      printf 'To resume unfinished setup, run the release for this checkout if it was published:\n' >&2
      printf '  curl -fsSL %s/install.sh | sh\n' "$release_url" >&2
      printf '  Windows PowerShell: irm %s/install.ps1 | iex\n' "$release_url" >&2
      printf 'If setup already finished, review your local changes, then run git pull --ff-only, just build, and just apply in the dotfiles checkout.\n' >&2
    elif [ "$directory" = "$AGENTS" ]; then
      printf 'Review and save any local changes, then restore the dotagents commit shown above and retry this release.\n' >&2
    fi
    exit 1
  fi
  safe_git -C "$directory" ls-tree -rz --full-tree "$wanted" > "$WORK/tree"
  [ "$(checksum "$WORK/tree")" = "$expected_tree" ] || fail "unexpected Git tree at $directory"
  changes="$(safe_git -C "$directory" status --porcelain --untracked-files=all)"
  [ -z "$changes" ] || fail "uncommitted files at $directory; kept the existing checkout as-is"
  # Use a fresh index to check tracked files even if the checkout's index has
  # skip-worktree or assume-unchanged entries. Do not update the original.
  (
    export GIT_INDEX_FILE="$WORK/index"
    rm -f "$GIT_INDEX_FILE"
    safe_git -C "$directory" read-tree "$wanted"
    safe_git -C "$directory" update-index --really-refresh -q
    safe_git -C "$directory" diff-files --quiet --
  ) || fail "tracked files differ from the pinned commit at $directory; kept the checkout as-is"
}

clone_at() {
  safe_git clone --quiet --no-checkout "$1" "$2"
  safe_git -C "$2" checkout --quiet -B main "$3"
  safe_git -C "$2" branch --quiet --set-upstream-to=origin/main main
  check_clone "$2" "$3" "$4"
}

publish_clone() {
  if exists "$2"; then fail "$2 appeared during setup; kept it as-is"; fi
  mv "$1" "$2"
}

plan() {
  echo "This sets up $(uname -n) for $USER:"
  if [ "$SYSTEM" = Darwin ] && ! xcode-select -p > /dev/null 2>&1; then echo "  - install Apple's command line tools"; fi
  if [ -n "$packages" ]; then echo "  - install $packages with sudo"; fi
  if ! find_nix; then echo "  - install Nix $NIX_VERSION"; fi
  if [ "$SYSTEM" = Darwin ] && [ ! -x /opt/homebrew/bin/brew ]; then echo "  - install Homebrew $HOMEBREW_VERSION"; fi
  printf '  - use dotfiles at %s (%s)\n' "$REVISION" "$CLONE"
  printf '  - use dotagents at %s (%s), register agent hooks and link rules and skills\n' "$AGENTS_REVISION" "$AGENTS"
  echo "  - install the verified Claude Code and Codex CLI releases if missing"
  echo "  - build, check, and apply the Nix configuration (downloads several GB)"
  if [ "$overwrite" = 1 ]; then
    echo "    This will overwrite settings you changed by hand when this repository declares a value."
  elif [ "$SYSTEM" = Darwin ]; then
    echo "    This activates the macOS system using sudo."
  elif [ -e /etc/NIXOS ]; then
    echo "    This activates the NixOS system using sudo."
  else
    echo "    This activates the Home Manager profile for $USER."
  fi
}

main() {
  REVISION=
  DOTFILES_TREE=
  AGENTS_REVISION=
  AGENTS_TREE=
  while [ "$#" -gt 0 ]; do
    [ "$#" -ge 2 ] || fail "$1 needs a value"
    case "$1" in
      --revision) REVISION="$2" ;;
      --tree) DOTFILES_TREE="$2" ;;
      --agents-revision) AGENTS_REVISION="$2" ;;
      --agents-tree) AGENTS_TREE="$2" ;;
      *) fail "unknown option: $1" ;;
    esac
    shift 2
  done
  printf '%s\n' "$REVISION" | grep -qxE '[0-9a-f]{40}' || fail "dotfiles requires a 40-digit commit"
  printf '%s\n' "$AGENTS_REVISION" | grep -qxE '[0-9a-f]{40}' || fail "dotagents requires a 40-digit commit"
  printf '%s\n' "$DOTFILES_TREE" | grep -qxE '[0-9a-f]{64}' || fail "dotfiles requires a tree SHA-256"
  printf '%s\n' "$AGENTS_TREE" | grep -qxE '[0-9a-f]{64}' || fail "dotagents requires a tree SHA-256"
  SYSTEM="$(uname -s)"
  USER="${USER:-$(id -un)}"
  export USER
  [ "$(id -u)" -ne 0 ] || fail "run this as your own user, not as root"
  case "$SYSTEM-$(uname -m)" in
    Darwin-arm64 | Linux-x86_64 | Linux-aarch64) ;;
    *) fail "this repository has no configuration for $SYSTEM on $(uname -m)" ;;
  esac
  WORK="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-setup.XXXXXX")"
  PARTIAL=
  AGENTS_PARTIAL=
  trap 'rm -rf "$WORK"; if [ -n "$PARTIAL" ]; then rm -rf "$PARTIAL"; fi; if [ -n "$AGENTS_PARTIAL" ]; then rm -rf "$AGENTS_PARTIAL"; fi' EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM

  if exists "$CLONE"; then check_clone "$CLONE" "$REVISION" "$DOTFILES_TREE"; fi
  if exists "$AGENTS"; then check_clone "$AGENTS" "$AGENTS_REVISION" "$AGENTS_TREE"; fi
  packages=
  if [ "$SYSTEM" = Linux ]; then packages="$(missing_packages | xargs)"; fi
  overwrite=0
  if [ "$SYSTEM" = Darwin ] && [ ! -e /run/current-system ]; then overwrite=1; fi
  plan

  if [ "$SYSTEM" = Darwin ] && ! xcode-select -p > /dev/null 2>&1; then
    [ -t 0 ] || fail "Apple command line tools require approval; run setup from a terminal"
    step "command line tools" install_command_line_tools
  fi
  if [ -n "$packages" ]; then step "packages" install_packages "$packages"; fi
  if ! find_nix; then step "Nix" install_nix; fi
  if [ "$SYSTEM" = Darwin ] && [ ! -x /opt/homebrew/bin/brew ]; then step "Homebrew" install_homebrew; fi

  dotfiles_source="$CLONE"
  agents_source="$AGENTS"
  if ! exists "$CLONE"; then
    mkdir -p "$(dirname "$CLONE")"
    PARTIAL="$(mktemp -d "$CLONE.partial.XXXXXX")"
    step "dotfiles clone" clone_at "$REPOSITORY" "$PARTIAL" "$REVISION" "$DOTFILES_TREE"
    dotfiles_source="$PARTIAL"
  fi
  if ! exists "$AGENTS"; then
    mkdir -p "$(dirname "$AGENTS")"
    AGENTS_PARTIAL="$(mktemp -d "$AGENTS.partial.XXXXXX")"
    step "dotagents clone" clone_at "$AGENTS_REPOSITORY" "$AGENTS_PARTIAL" "$AGENTS_REVISION" "$AGENTS_TREE"
    agents_source="$AGENTS_PARTIAL"
  fi

  export NIX_CONFIG="experimental-features = nix-command flakes"
  bun="$(nix shell --inputs-from "$dotfiles_source" nixpkgs#bun --command sh -c 'command -v bun')"
  export PATH="$(dirname "$bun"):$PATH"
  "$bun" --config=/dev/null --no-env-file --no-install "$dotfiles_source/scripts/setup-dotagents.ts" --check-targets "$AGENTS" "$agents_source"
  dependency_source="$agents_source"
  if [ -z "$AGENTS_PARTIAL" ]; then
    # Reproduce the locked install without reading the existing clone's ignored dependencies.
    dependency_source="$WORK/dotagents-dependencies"
    mkdir "$dependency_source"
    cp "$agents_source/package.json" "$agents_source/bun.lock" "$dependency_source/"
  fi
  # An explicit config replaces bunfig.toml in the checkout. Isolate HOME and
  # XDG_CONFIG_HOME too, because Bun install loads the global config separately.
  mkdir "$WORK/bun-home"
  step "dotagents dependencies" env HOME="$WORK/bun-home" XDG_CONFIG_HOME="$WORK/bun-home" \
    BUN_INSTALL_CACHE_DIR="$WORK/bun-cache" "$bun" install --cwd "$dependency_source" \
    --config=/dev/null --no-env-file --frozen-lockfile --ignore-scripts
  "$bun" --config=/dev/null --no-env-file --no-install "$dotfiles_source/scripts/setup-dotagents.ts" --check "$AGENTS" "$agents_source" "$dependency_source"

  if [ -n "$PARTIAL" ]; then
    publish_clone "$PARTIAL" "$CLONE"
    PARTIAL=
  fi
  if [ -n "$AGENTS_PARTIAL" ]; then
    publish_clone "$AGENTS_PARTIAL" "$AGENTS"
    AGENTS_PARTIAL=
  fi
  cd "$CLONE"
  step "official agent CLIs" sh scripts/agent-clis.sh --install-verified
  export DOTFILES_BUILD_DIR="$WORK/build"
  step "build" nix run '.#build'
  if [ "$SYSTEM" = Darwin ] || [ -e /etc/NIXOS ]; then need_sudo; fi
  if [ "$overwrite" = 1 ]; then
    step "apply" nix run '.#apply' -- --confirm-overwrite
  else
    step "apply" nix run '.#apply'
  fi
  step "agent links and hooks" "$bun" --config=/dev/null --no-env-file --no-install scripts/setup-dotagents.ts --link "$AGENTS"
  step "agent CLI check" sh scripts/agent-clis.sh --check
  echo "[ok] done. Open a new terminal. Manual steps: $CLONE/docs/manual-steps.md"
}

main "$@"
