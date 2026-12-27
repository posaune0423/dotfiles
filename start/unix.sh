#!/bin/sh
# Set up a Mac or a Linux machine from nothing: install Nix, clone this
# repository, build, and activate. Says what it will change and asks first. Safe
# to run again: it skips what is already there.
#   sh start/unix.sh [--yes] [--revision <commit>]
#
# README.md has the command that downloads this file and checks its hash. After a
# change here, run `bun scripts/start-files.ts --write`.
set -eu

# What gets built: a commit on main that passed the full checks. Git compares
# every file with this ID. `--revision` takes another one.
REVISION=""
REPOSITORY="${DOTFILES_REPOSITORY:-https://github.com/posaune0423/dotfiles.git}"
CLONE="$HOME/ghq/github.com/posaune0423/dotfiles"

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

# download <url> <sha256> <file>: the file exists only when the hash is right.
download() {
  curl --fail --silent --show-error --location --proto '=https' --retry 3 "$1" -o "$3.unchecked"
  if has sha256sum; then actual="$(sha256sum "$3.unchecked")"; else actual="$(shasum -a 256 "$3.unchecked")"; fi
  [ "${actual%% *}" = "$2" ] || fail "$1 has the hash ${actual%% *}, not $2"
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
    sudo apt-get update -qq
    sudo apt-get install -y -qq ca-certificates $1
  elif has dnf; then
    sudo dnf install -y $1
  elif has pacman; then
    sudo pacman -S --needed --noconfirm $1
  elif has zypper; then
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
  sudo installer -pkg "$pkg" -target /
}

# Next to the final place first, so a clone that was cut off is never used.
clone() {
  mkdir -p "$(dirname "$CLONE")"
  PARTIAL="$(mktemp -d "$CLONE.partial.XXXXXX")"
  git clone --quiet --no-checkout "$REPOSITORY" "$PARTIAL"
  git -C "$PARTIAL" checkout --quiet -B main "$REVISION"
  git -C "$PARTIAL" branch --quiet --set-upstream-to=origin/main main
  git -C "$PARTIAL" submodule --quiet update --init --recursive
  mv "$PARTIAL" "$CLONE"
  PARTIAL=
}

plan() {
  echo "This sets up $(uname -n) for $USER. It will:"
  if [ "$SYSTEM" = Darwin ] && ! xcode-select -p > /dev/null 2>&1; then echo "  - install Apple's command line tools"; fi
  if [ -n "$packages" ]; then echo "  - install $packages with the package manager (sudo)"; fi
  if ! find_nix; then echo "  - install Nix $NIX_VERSION: /nix, build users, and a service (sudo)"; fi
  if [ "$SYSTEM" = Darwin ] && [ ! -x /opt/homebrew/bin/brew ]; then echo "  - install Homebrew $HOMEBREW_VERSION (sudo)"; fi
  if [ -e "$CLONE" ]; then
    echo "  - use the clone that is already in $CLONE, as it is"
  else
    echo "  - clone $REPOSITORY at $REVISION into $CLONE"
  fi
  if [ "$SYSTEM" = Darwin ]; then
    echo "  - prepare the official Claude Code and Codex installs for the Mac preflight"
  fi
  echo "  - build the tools and settings of this repository (downloads several GB)"
  if [ "$SYSTEM" = Darwin ]; then
    echo "  - activate them: apps, links in $HOME, and macOS settings (sudo)"
    if [ ! -e /run/current-system ]; then echo "    Settings that you changed by hand are overwritten where this repository has its own value."; fi
  elif [ -e /etc/NIXOS ]; then
    echo "  - activate them as this machine's NixOS system (sudo)"
  else
    echo "  - activate them: tools and links in $HOME. The rest of the system stays as it is."
  fi
}

main() {
  yes=0
  explicit_revision=0
  while [ "$#" -gt 0 ]; do
    case "$1" in
      --yes) yes=1 ;;
      --revision)
        [ "$#" -ge 2 ] || fail "--revision needs a commit"
        REVISION="$2"
        explicit_revision=1
        shift
        ;;
      *) fail "unknown option: $1" ;;
    esac
    shift
  done
  SYSTEM="$(uname -s)"
  USER="${USER:-$(id -un)}"
  export USER
  [ "$(id -u)" -ne 0 ] || fail "run this as your own user, not as root"
  case "$SYSTEM-$(uname -m)" in
    Darwin-arm64 | Linux-x86_64 | Linux-aarch64) ;;
    *) fail "this repository has no configuration for $SYSTEM on $(uname -m)" ;;
  esac
  if [ "$explicit_revision" -eq 1 ] || [ ! -e "$CLONE" ]; then
    printf '%s' "$REVISION" | grep -qxE '[0-9a-f]{40}' || fail "no commit to install; name one with --revision <40 digits>"
  fi
  if [ "$explicit_revision" -eq 1 ] && [ -e "$CLONE" ]; then
    [ -e "$CLONE/.git" ] && has git &&
      head="$(git --no-optional-locks -C "$CLONE" rev-parse --verify 'HEAD^{commit}' 2> /dev/null)" ||
      fail "could not verify HEAD in the clone at $CLONE"
    [ "$head" = "$REVISION" ] || fail "the clone at $CLONE is at $head, not $REVISION"
  fi
  packages=""
  if [ "$SYSTEM" = Linux ]; then packages="$(missing_packages | xargs)"; fi

  plan
  if [ "$yes" -eq 0 ]; then
    [ -t 0 ] || fail "no terminal to ask; pass --yes to go on"
    printf 'Go on? [y/N] '
    read -r answer
    case "$answer" in
      y | Y | yes) ;;
      *) fail "stopped, nothing was changed" ;;
    esac
  fi

  WORK=
  PARTIAL=
  trap 'if [ -n "$WORK" ]; then rm -rf "$WORK"; fi; if [ -n "$PARTIAL" ]; then rm -rf "$PARTIAL"; fi' EXIT
  trap 'exit 129' HUP
  trap 'exit 130' INT
  trap 'exit 143' TERM
  WORK="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-start.XXXXXX")"

  if [ "$SYSTEM" = Darwin ] && ! xcode-select -p > /dev/null 2>&1; then step "command line tools" install_command_line_tools; fi
  if [ -n "$packages" ]; then step "packages" install_packages "$packages"; fi
  if ! find_nix; then step "Nix" install_nix; fi
  if [ "$SYSTEM" = Darwin ] && [ ! -x /opt/homebrew/bin/brew ]; then step "Homebrew" install_homebrew; fi
  if [ ! -e "$CLONE" ]; then step "clone" clone; fi

  cd "$CLONE"
  export NIX_CONFIG="experimental-features = nix-command flakes"
  # Older revisions bundled both CLIs in Nix and had no vendor setup script.
  if [ "$SYSTEM" = Darwin ] && [ -f scripts/agent-clis.sh ]; then
    if [ ! -x "$HOME/.local/bin/claude" ] || [ ! -x "$HOME/.local/bin/codex" ]; then
      step "official agent CLIs" sh scripts/agent-clis.sh --install-verified
    fi
    step "agent CLI preflight" sh scripts/agent-clis.sh --check
  fi
  step "build" nix run '.#build'
  if [ "$SYSTEM" = Darwin ] && [ ! -e /run/current-system ]; then
    step "apply" nix run '.#apply' -- --overwrite
  else
    step "apply" nix run '.#apply'
  fi
  echo "[ok] done. Open a new terminal. What is left to do by hand: $CLONE/docs/manual-steps.md"
}

# Called on the last line, so a file that was cut off does nothing.
main "$@"
