#!/bin/bash
# Set up a new Linux machine from the README release command, in a clean
# Ubuntu container and as a user without root. Then open login shells, run the
# start command again, and roll back.
#   bash scripts/verify_linux_home.sh
#
# Needs Docker. Nothing outside the container changes. Prints how long each step
# took. Downloads several GB.
set -euo pipefail

# ubuntu:24.04, the same manifest for both processors
IMAGE="ubuntu@sha256:541f4bc68ba6724c7bbf055e3f8e9fd1be134f690a5521a22e7904249ed82f09"
CHECKOUT_BELOW_HOME="ghq/github.com/posaune0423/dotfiles"

outside() {
  local repo work
  repo="$(cd -- "$(dirname -- "$0")/.." && pwd)"
  work="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-linux-home.XXXXXX")"
  # shellcheck disable=SC2064 # the folder is known now
  trap "rm -rf '$work'" EXIT
  # A copy whose main is this commit, so check-drift has a branch to compare with.
  git clone --quiet --bare "$repo" "$work/repo.git"
  git -C "$work/repo.git" update-ref refs/heads/main "$(git -C "$repo" rev-parse HEAD)"
  git -C "$work/repo.git" symbolic-ref HEAD refs/heads/main
  git -C "$work/repo.git" rev-parse refs/heads/main > "$work/commit"
  bun --no-env-file --no-install "$repo/scripts/setup-release.ts" --candidate "$(cat "$work/commit")" "$work/assets"
  git -C "$repo" show "$(cat "$work/commit"):scripts/install-unix.sh" > "$work/assets/install-unix.sh"
  sed -n '/^curl .*\/releases\/latest\/download\/install\.sh | sh$/p' "$repo/README.md" | head -n 1 > "$work/command"
  test -s "$work/command"
  cp "$0" "$work/verify.sh"
  mkdir "$work/bin"
  cp "$repo/scripts/setup-fixture-curl.sh" "$work/bin/curl"
  chmod +x "$work/bin/curl"
  docker run --rm --label dotfiles-linux-test --volume "$work:/setup:ro" "$IMAGE" bash /setup/verify.sh --as-root
}

as_root() {
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -qq
  # The README needs curl. The rest of the tooling is up to the installer.
  apt-get install -y -qq --no-install-recommends sudo curl ca-certificates > /dev/null
  # Another name than anyone uses, so nothing can depend on one.
  useradd --create-home --shell /bin/bash someone
  echo "someone ALL=(ALL) NOPASSWD: ALL" > /etc/sudoers.d/someone
  cp -R /setup/repo.git /tmp/dotfiles.git
  chown -R someone:someone /tmp/dotfiles.git
  su - someone -c 'bash /setup/verify.sh --as-user'
}

# The later checks still run, so one run shows every failure.
FAIL=0
fail() {
  echo "[fail] $1" >&2
  FAIL=1
}

# A login shell as a terminal or SSH starts it: with nothing inherited.
login() {
  env -i HOME="$HOME" USER="$USER" TERM=xterm-256color PATH=/usr/local/bin:/usr/bin:/bin "$HOME/.nix-profile/bin/$1" -l "${@:2}"
}

check_shells() {
  local tool shell found
  for tool in git nvim rg claude codex node mise zsh fish nix; do
    for shell in fish zsh bash; do
      found="$(login "$shell" -c "command -v $tool")" || fail "$shell: no $tool"
      case "$found" in
        "$HOME/.nix-profile/bin/$tool" | "/nix/var/nix/profiles/default/bin/$tool") ;;
        # In front of the Nix version; check_pins looks at which one it runs.
        "$HOME/.config/mise/guard/node") ;;
        *) fail "$shell: $tool is $found" ;;
      esac
    done
  done
  if [ "$(login bash -c 'printf "%s\n" "${LOCALE_ARCHIVE:-}"')" != "$HOME/.nix-profile/lib/locale/locale-archive" ]; then
    fail "bash: the login shell did not export the Nix locale archive"
  fi
  # An interactive shell loads every plugin and the prompt.
  for shell in fish zsh; do
    login "$shell" -i -c 'echo started' > /tmp/out 2> /tmp/err < /dev/null || true
    grep -q started /tmp/out || {
      cat /tmp/err >&2
      fail "$shell does not start"
    }
    if [ -s /tmp/err ]; then
      echo "[note] $shell writes to stderr:"
      head -n 5 /tmp/err
    fi
  done
  # A program from Nix counts one character only when it can read the locale.
  for shell in fish zsh bash; do
    [ "$(login "$shell" -c "zsh -fc 'x=あ; echo \${#x}'")" = 1 ] || fail "$shell: programs from Nix have no UTF-8 locale"
  done
  echo "[ok] login shells find the tools in the profile"
}

# mise downloads what a project pins, and the Nix version runs everywhere else.
check_pins() {
  local shell tool file version nix
  while read -r tool file version; do
    mkdir -p "$HOME/projects/$tool"
    echo "$version" > "$HOME/projects/$tool/$file"
    nix="$("$HOME/.nix-profile/bin/$tool" --version)"
    for shell in fish zsh; do
      case "$(login "$shell" -c "cd ~/projects/$tool && $tool --version" 2> /tmp/err | tr -d v)" in
        "$version"* | *" $version"*) ;;
        *)
          tail -n 20 /tmp/err >&2
          fail "$shell: $tool is not the version $version that the project pins"
          ;;
      esac
      [ "$(login "$shell" -c "cd ~/projects && $tool --version")" = "$nix" ] || fail "$shell: $tool outside the project is not from Nix"
    done
  done << 'EOF'
node .nvmrc 24.11.1
python3 .python-version 3.12
ruby .ruby-version 3.4.1
EOF
  echo "[ok] projects get the Node.js, Python, and Ruby that they pin"
}

check_links() {
  local generation table target source count=0
  generation="$(nix eval --impure --raw '.#homeConfigurations.default.activationPackage')"
  table="$(nix-store --query --requisites "$generation" | grep -e '-dotfiles-links\.tsv$')"
  while IFS=$'\t' read -r target source; do
    [ "$(readlink -e "$HOME/$target")" = "$(readlink -e "$HOME/$CHECKOUT_BELOW_HOME/$source")" ] ||
      fail "$target does not lead to $source in the clone"
    count=$((count + 1))
  done < "$table"
  [ "$count" -gt 10 ] || fail "only $count links"
  echo "[ok] $count links lead into the clone"
}

# Every link and generation. Files that a program writes while it runs are not part of it.
snapshot() {
  find "$HOME" -path "$HOME/ghq" -prune -o -path "$HOME/.cache" -prune -o -type l -printf '%p -> %l\n' | sort
}

start() {
  local begin
  begin="$(date +%s)"
  PATH="/setup/bin:$PATH" SETUP_FIXTURE_ASSETS=/setup/assets \
    SETUP_FIXTURE_REVISION="$(cat /setup/commit)" DOTFILES_REPOSITORY=file:///tmp/dotfiles.git \
    sh /setup/command < /dev/null || return $?
  printf '[time] whole setup: %s seconds\n' "$(($(date +%s) - begin))"
}

same_again() {
  snapshot > /tmp/before
  start > /tmp/second 2>&1 || {
    cat /tmp/second >&2
    fail "the start command failed the second time"
  }
  grep -E '^\[time\]' /tmp/second
  snapshot > /tmp/after
  diff /tmp/before /tmp/after || fail "the second run changed the links above"
  git diff --exit-code || fail "the second run changed the clone"
  echo "[ok] running the start command again changes nothing"
}

expect_drift() {
  local expected="$1" code=0
  nix run '.#check-drift' > /tmp/drift 2> /tmp/err || code=$?
  if [ "$code" -ne "$expected" ]; then
    cat /tmp/drift /tmp/err >&2
    fail "check-drift ended with $code, not $expected"
  fi
  tail -n 1 /tmp/drift
}

roll_back() {
  local first
  first="$(nix eval --impure --raw '.#homeConfigurations.default.activationPackage')"
  mkdir -p ~/.config/dotfiles-private
  echo '{ home.file.marker.text = "from the private module"; }' > ~/.config/dotfiles-private/home.nix
  nix run '.#build' 2> /tmp/err || {
    cat /tmp/err >&2
    fail "the build with a private module failed"
  }
  nix run '.#apply' > /dev/null
  [ -e ~/marker ] || fail "the private module was not used"
  nix run '.#rollback' > /dev/null
  [ ! -e ~/marker ] || fail "the rollback left a file of the newer generation"
  rm ~/.config/dotfiles-private/home.nix
  expect_drift 0
  [ "$(nix eval --impure --raw '.#homeConfigurations.default.activationPackage')" = "$first" ] || fail "another first generation"
  echo "[ok] the rollback restored the first generation"
}

as_user() {
  export USER=someone
  start
  cd "$HOME/$CHECKOUT_BELOW_HOME"
  # shellcheck source=/dev/null
  . "$HOME/.nix-profile/etc/profile.d/nix.sh"
  export NIX_CONFIG="experimental-features = nix-command flakes"
  du -sh /nix/store
  check_shells
  check_pins
  check_links
  login bash -c 'claude --version && codex --version' || fail "agent CLIs did not start from a fresh shell"
  test -L "$HOME/.codex/hooks.json" && test -L "$HOME/.claude/hooks" || fail "agent hook registration is missing"
  sh scripts/verify_https.sh || fail "a tool cannot make an HTTPS request"
  same_again
  expect_drift 0
  roll_back
  [ "$FAIL" -eq 0 ] || exit 1
  echo "[ok] a new user on a clean Ubuntu has the tools, shells, and links"
}

case "${1:-}" in
  "") outside ;;
  --as-root) as_root ;;
  --as-user) as_user ;;
  *)
    echo "unknown argument: $1" >&2
    exit 1
    ;;
esac
