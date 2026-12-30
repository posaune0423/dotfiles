#!/bin/sh
# Prepare vendor-managed installs as the login user, before switching Nix generations.
set -eu

case "${1:-}" in
  --check | --install | --install-verified) mode="$1" ;;
  *)
    echo "usage: sh scripts/agent-clis.sh --check|--install|--install-verified" >&2; exit 2
    ;;
esac
if [ "$#" -ne 1 ] || [ "$(id -u)" -eq 0 ]; then
  echo "[fail] run as the user who will use Claude Code and Codex, without sudo" >&2
  exit 1
fi

home="$(cd "$HOME" && pwd -P)"
bin="$home/.local/bin"

# Digests from the Claude release manifest and the Codex GitHub release.
CLAUDE_BOOTSTRAP_VERSION=2.1.358
CODEX_BOOTSTRAP_VERSION=0.180.0

select_bootstrap() {
  case "$(uname -s)-$(uname -m)" in
    Darwin-arm64)
      claude_platform=darwin-arm64
      claude_sha256=82c0947e258f28cc8531d6d37fb367f06f2731c9bc06368a54038250c34b8d89
      codex_platform=aarch64-apple-darwin
      codex_sha256=5f97f7d00c22de7823bfd2da5561a0f76c444749b7b0917fd6ffaa33831934b1
      ;;
    Linux-aarch64)
      claude_platform=linux-arm64
      claude_sha256=8e28298e689f84b8fbe66f09ecf9acade601a50383a2bf4631bb33dd1c21c401
      codex_platform=aarch64-unknown-linux-musl
      codex_sha256=bb96fb69894e0047233cb116a231cb14048c48245dd3a78cc4133925e5c580d8
      ;;
    Linux-x86_64)
      claude_platform=linux-x64
      claude_sha256=b4867406bbf4053e627d466a46dde08b509962e4f0cd240deefc08ed440617d5
      codex_platform=x86_64-unknown-linux-musl
      codex_sha256=2cb8bcc392ab7d5a18e767bbd7350fbd88d499ada25d6ba7baaf33dc10b70cb2
      ;;
    *)
      echo "[fail] no pinned agent CLI packages for $(uname -s)-$(uname -m)" >&2; exit 1
      ;;
  esac
}

download_verified() {
  curl -qfsSL --proto '=https' --proto-redir '=https' --connect-timeout 10 --max-time 600 "$1" -o "$3"
  if command -v sha256sum > /dev/null 2>&1; then
    actual="$(sha256sum "$3")"
  else
    actual="$(shasum -a 256 "$3")"
  fi
  if [ "${actual%% *}" != "$2" ]; then
    echo "[fail] SHA-256 mismatch for $1" >&2
    exit 1
  fi
}

ensure_directory() {
  destination_dir="$1"
  while [ "$destination_dir" != "$home" ]; do
    if [ -L "$destination_dir" ] || { [ -e "$destination_dir" ] && [ ! -d "$destination_dir" ]; }; then
      echo "[fail] cannot create a CLI under $destination_dir; kept it as-is" >&2
      exit 1
    fi
    destination_dir="$(dirname "$destination_dir")"
  done
  mkdir -p "$1"
}

ensure_link() {
  if [ "$(readlink "$2" 2> /dev/null || true)" = "$1" ]; then return; fi
  if [ -e "$2" ] || [ -L "$2" ]; then
    echo "[fail] existing $2 was kept as-is" >&2
    exit 1
  fi
  ln -s "$1" "$2"
}

install_codex_package() {
  standalone="$home/.codex/packages/standalone"
  release_name="$CODEX_BOOTSTRAP_VERSION-$codex_platform"
  release_dir="$standalone/releases/$release_name"
  ensure_directory "$standalone/releases"
  ensure_directory "$bin"
  if { [ -e "$standalone/current" ] || [ -L "$standalone/current" ]; } &&
    [ "$(readlink "$standalone/current" 2> /dev/null || true)" != "releases/$release_name" ]; then
    echo "[fail] existing $standalone/current was kept as-is" >&2
    exit 1
  fi
  archive="codex-package-$codex_platform.tar.gz"
  download_verified "https://github.com/openai/codex/releases/download/rust-v$CODEX_BOOTSTRAP_VERSION/$archive" \
    "$codex_sha256" "$work/$archive"
  stage="$(mktemp -d "$standalone/releases/.dotfiles-stage.XXXXXX")"
  tar -xzf "$work/$archive" -C "$stage"
  test -x "$stage/bin/codex"
  test -x "$stage/bin/codex-code-mode-host"
  ensure_link bin/codex "$stage/codex"
  if [ -e "$release_dir" ] || [ -L "$release_dir" ]; then
    if [ -L "$release_dir" ] || ! diff -qr "$stage" "$release_dir" > /dev/null; then
      echo "[fail] existing $release_dir differs from the verified release; kept it as-is" >&2
      exit 1
    fi
    rm -rf "$stage"
  else
    mv "$stage" "$release_dir"
  fi
  stage=
  ensure_link "releases/$release_name" "$standalone/current"
  ensure_link "$standalone/current/codex" "$bin/codex"
}

install_claude_binary() {
  versions="$home/.local/share/claude/versions"
  release="$versions/$CLAUDE_BOOTSTRAP_VERSION"
  ensure_directory "$bin"
  ensure_directory "$versions"
  if [ -e "$release" ] || [ -L "$release" ]; then
    if [ -L "$release" ] || [ ! -f "$release" ] || [ ! -x "$release" ] || ! cmp -s "$installer" "$release"; then
      echo "[fail] existing $release differs from the verified release; kept it as-is" >&2
      exit 1
    fi
  else
    stage="$(mktemp "$versions/.dotfiles-stage.XXXXXX")"
    cp "$installer" "$stage"
    chmod u+x "$stage"
    ln "$stage" "$release"
    rm -f "$stage"
    stage=
  fi
  ensure_link "$release" "$bin/claude"
}

check_tool() (
  tool="$1"
  shift
  case "$tool" in
    claude) expected="$home/.local/share/claude/versions" ;;
    codex) expected="$home/.codex/packages/standalone/releases" ;;
  esac
  expected="$(readlink -f "$expected" 2> /dev/null)" || return 1
  target="$(readlink -f "$bin/$tool" 2> /dev/null)" || return 1
  case "$target" in
    "$expected"/*)
      [ -x "$target" ] || return 1
      if [ "$tool" = codex ]; then
        # Even --version creates process-specific links under CODEX_HOME.
        check_home="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-codex-check.XXXXXX")" || return 1
        trap 'rm -rf "$check_home"' EXIT
        set -- "CODEX_HOME=$check_home"
      fi
      env -i HOME="$home" PATH="$bin:/usr/bin:/bin:/usr/sbin:/sbin" "$@" "$bin/$tool" --version < /dev/null
      ;;
    *) return 1 ;;
  esac
)

install_tool() {
  case "$1" in
    claude)
      url=https://claude.ai/install.sh
      interpreter=/bin/bash
      ;;
    codex)
      url=https://chatgpt.com/codex/install.sh
      interpreter=/bin/sh
      ;;
  esac
  # Putting the destination on PATH avoids installer edits to shell profiles.
  # Do not pass an Orca account's CODEX_HOME or CLAUDE_CONFIG_DIR to the installers.
  work="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-agent-cli.XXXXXX")"
  stage=
  trap 'rm -rf "$work"; if [ -n "$stage" ]; then rm -rf "$stage"; fi' EXIT
  trap 'exit 1' HUP INT TERM
  installer="$work/install"
  if [ "$mode" = --install-verified ]; then
    select_bootstrap
    if [ "$1" = codex ]; then
      install_codex_package
    else
      download_verified "https://downloads.claude.ai/claude-code-releases/$CLAUDE_BOOTSTRAP_VERSION/$claude_platform/claude" \
        "$claude_sha256" "$installer"
      install_claude_binary
    fi
  else
    /usr/bin/curl --fail --silent --show-error --location --connect-timeout 10 --max-time 60 "$url" -o "$installer"
    env -i HOME="$home" TMPDIR="${TMPDIR:-/tmp}" SHELL="$interpreter" \
      PATH="$bin:/usr/bin:/bin:/usr/sbin:/sbin" CODEX_NON_INTERACTIVE=1 \
      "$interpreter" "$installer" < /dev/null
  fi
  rm -rf "$work"
  trap - EXIT HUP INT TERM
}

for tool in claude codex; do
  if [ "$mode" != --check ] && [ ! -e "$bin/$tool" ] && [ ! -L "$bin/$tool" ]; then
    install_tool "$tool"
  fi
  if ! check_tool "$tool"; then
    echo "[fail] $bin/$tool is not a working vendor install. See docs/nix-migration.md, step 4." >&2
    exit 1
  fi
done

if [ "$mode" = --check ]; then
  for tool in claude codex; do
    shim="${MISE_DATA_DIR:-$home/.local/share/mise}/shims/$tool"
    if [ -e "$shim" ] || [ -L "$shim" ]; then
      echo "[fail] $shim can shadow $tool. See docs/nix-migration.md, step 4." >&2
      exit 1
    fi
  done
fi
