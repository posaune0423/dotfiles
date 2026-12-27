#!/bin/sh
# Test the switch for 1Password (docs/secrets.md) with a stand-in agent and keys
# made here: off, on, and on while the agent is missing, empty, or refuses.
# It never uses the real 1Password, a real key, or the network.
set -eu

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
# Short, because the path of a socket may have about 100 characters.
WORK_DIR="$(mktemp -d /tmp/op.XXXXXX)"
agents=""
# shellcheck disable=SC2064,SC2086 # a list of process IDs
cleanup() {
  [ -z "$agents" ] || kill $agents 2> /dev/null || true
  rm -rf "$WORK_DIR"
}
trap cleanup EXIT HUP INT TERM

# A hook that runs this test hands its own repository down through variables.
# shellcheck disable=SC2046 # a list of names
unset $(git rev-parse --local-env-vars) SSH_AUTH_SOCK SSH_ASKPASS DISPLAY 2> /dev/null || true
export HOME="$WORK_DIR/h" GIT_CONFIG_NOSYSTEM=1 SHELL=/bin/sh
LOG="$WORK_DIR/log"
SWITCH="$HOME/.config/dotfiles-private/1password.gitconfig"
mkdir -p "$HOME/.config/git" "$HOME/.config/dotfiles-private" "$WORK_DIR/bin"
ln -s "$REPO_ROOT/.config/git/1password" "$HOME/.config/git/1password"
ln -s "$REPO_ROOT/.gitconfig" "$HOME/.gitconfig"
ln -s "$REPO_ROOT/.commit_template" "$HOME/.commit_template"

fail() {
  echo "[fail] $1" >&2
  [ ! -s "$LOG" ] || cat "$LOG" >&2
  exit 1
}
must_pass() {
  what="$1"
  shift
  "$@" > "$LOG" 2>&1 || fail "$what"
}
# must_stop <what> <text that it prints> <command>...
must_stop() {
  what="$1"
  text="$2"
  shift 2
  if "$@" > "$LOG" 2>&1; then fail "$what: succeeded"; fi
  grep -qF "$text" "$LOG" || fail "$what: does not say '$text'"
}
says() { grep -qF "$1" "$LOG" || fail "$2: does not say '$1'"; }

ssh-keygen -q -t ed25519 -N '' -C test -f "$WORK_DIR/key"
printf 'test@example.com %s\n' "$(cat "$WORK_DIR/key.pub")" > "$WORK_DIR/signers"

case "$(uname)" in
  Darwin) conf=ssh-macos.conf ;;
  *) conf=ssh-linux.conf ;;
esac
READY="$HOME/.config/git/1password/agent-ready.sh"
SOCKET="$("$READY" socket)"
mkdir -p "$(dirname "$SOCKET")"

# ssh finds ~ through the account and not through HOME. This gives it the test home,
# and an own configuration, so nothing in the real ~/.ssh is read.
printf 'ServerAliveInterval 7\nServerAliveCountMax 9\n' > "$WORK_DIR/before"
{
  echo 'ServerAliveInterval 7'
  sed "/IdentityAgent/s|~|$HOME|" "$REPO_ROOT/.config/git/1password/$conf"
  # What follows must not depend on the switch.
  echo 'ServerAliveCountMax 9'
} > "$WORK_DIR/after"
{
  echo "IdentityAgent $WORK_DIR/chosen"
  cat "$WORK_DIR/after"
} > "$WORK_DIR/own"
# settings <configuration>: what ssh would use for a host
settings() { ssh -T -G -F "$WORK_DIR/$1" example.invalid; }
same_as_before() {
  settings before > "$WORK_DIR/settings-before" 2> "$LOG"
  settings after > "$WORK_DIR/settings-after" 2> "$LOG" || fail "$1: ssh"
  cmp -s "$WORK_DIR/settings-before" "$WORK_DIR/settings-after" || fail "$1: SSH uses other settings"
}

mkdir "$WORK_DIR/repo"
cd "$WORK_DIR/repo"
git init -q
git config gpg.ssh.allowedSignersFile "$WORK_DIR/signers"
git config user.email test@example.com
commit() { git commit --quiet --allow-empty -m test; }
signed() { git cat-file commit HEAD | grep -q 'BEGIN SSH SIGNATURE'; }

# start_agent [variable=value]...: 1Password, played by ssh-agent
start_agent() {
  rm -f "$SOCKET"
  eval "$(env "$@" ssh-agent -s -a "$SOCKET" | grep -v '^echo')"
  agents="$agents $SSH_AGENT_PID"
  unset SSH_AUTH_SOCK SSH_AGENT_PID
}
stop_agents() {
  # shellcheck disable=SC2086 # a list of process IDs
  kill $agents
  agents=""
  rm -f "$SOCKET"
}
add_key() { SSH_AUTH_SOCK="$SOCKET" ssh-add -q "$@" "$WORK_DIR/key" 2> "$LOG" || fail "ssh-add"; }

# --- off: as if none of this existed, also while 1Password runs ------------------
start_agent
add_key
cat > "$SWITCH.off" << CONFIG
[include]
	path = ~/.config/git/1password/config
[user]
	signingKey = key::$(cut -d ' ' -f 1,2 "$WORK_DIR/key.pub")
CONFIG
same_as_before "off"
[ ! -s "$LOG" ] || fail "off: ssh prints something"
must_pass "off: commit" commit
if signed; then fail "off: the commit is signed"; fi

# The owner tries one commit before turning the switch on.
must_pass "trial: commit" git -c include.path="$SWITCH.off" commit --quiet --allow-empty -m test
signed || fail "trial: the commit is not signed"

# --- on ---------------------------------------------------------------------------
mv "$SWITCH.off" "$SWITCH"
for shell in sh bash zsh fish; do
  # ssh runs the test through the login shell.
  path="$(command -v "$shell")" || continue
  SHELL="$path" settings after > "$WORK_DIR/settings-after" 2> "$LOG" || fail "on: ssh with $shell"
  grep -qxF "identityagent $SOCKET" "$WORK_DIR/settings-after" || fail "on: SSH does not use the agent with $shell"
done
settings own | grep -qxF "identityagent $WORK_DIR/chosen" || fail "on: the setting in ~/.ssh/config does not win"
must_pass "on: commit" commit
signed || fail "on: the commit is not signed"
must_pass "on: the signature is not valid" git verify-commit HEAD
must_pass "on: commit without 1Password" git -c commit.gpgSign=false commit --quiet --allow-empty -m test
if signed; then fail "on: commit.gpgSign=false still signs"; fi
# The variables for bots from docs/manual-steps.md.
bot() {
  env GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=commit.gpgSign GIT_CONFIG_VALUE_0=false \
    GIT_CONFIG_KEY_1=url.https://github.com/.insteadOf GIT_CONFIG_VALUE_1=git@github.com: "$@"
}
must_pass "on: bots" bot git commit --quiet --allow-empty -m test
[ "$(bot git ls-remote --get-url git@github.com:a/b)" = https://github.com/a/b ] || fail "on: bots still use SSH"
if signed; then fail "on: the variables for bots do not stop the signature"; fi

# --- on, and 1Password does not help ---------------------------------------------
stop_agents
same_as_before "missing"
says "the SSH agent does not answer" "missing: ssh"
before="$(git rev-parse HEAD)"
must_stop "missing: commit" "the SSH agent does not answer" commit

start_agent
same_as_before "empty"
says "the SSH agent offers no key" "empty: ssh"
must_stop "empty: commit" "the SSH agent offers no key" commit
stop_agents

# ssh-agent asks before each use of this key, and `false` answers no.
start_agent SSH_ASKPASS="$(command -v false)" SSH_ASKPASS_REQUIRE=force DISPLAY=:0
add_key -c
must_stop "refused: commit" "1Password: no signature" commit
[ "$(git rev-parse HEAD)" = "$before" ] || fail "a commit without a signature was made"

# Reading signatures needs no 1Password.
stop_agents
must_pass "missing: verify" git verify-commit HEAD~2

# --- WSL, with stand-ins for the programs of Windows -------------------------------
sed -i.bak 's|1password/config$|1password/config-wsl|' "$SWITCH"
must_stop "WSL without ssh.exe" "ssh.exe not found" git ls-remote git@example.invalid:a/b
must_stop "WSL without the signer" "op-ssh-sign-wsl.exe not found" commit

# shellcheck disable=SC2016 # expanded when the stand-ins run
{
  printf '#!/bin/sh\necho "ssh.exe got: $*" >&2\nexit 1\n' > "$WORK_DIR/bin/ssh.exe"
  printf '#!/bin/sh\nexit "${WINDOWS_AGENT:-0}"\n' > "$WORK_DIR/bin/ssh-add.exe"
  printf '#!/bin/sh\n[ -z "${WINDOWS_AGENT:-}" ] && SSH_AUTH_SOCK="%s" exec ssh-keygen "$@"\nexit 1\n' "$SOCKET" > "$WORK_DIR/bin/op-ssh-sign-wsl.exe"
}
chmod +x "$WORK_DIR"/bin/*
export PATH="$WORK_DIR/bin:$PATH"
start_agent
add_key
must_pass "WSL: commit" commit
signed || fail "WSL: the commit is not signed"
must_pass "WSL: the signature is not valid" git verify-commit HEAD
must_stop "WSL: fetch" "ssh.exe got: " git ls-remote git@example.invalid:a/b
says "git@example.invalid git-upload-pack 'a/b'" "WSL: fetch"
if grep -q 1Password "$LOG"; then fail "WSL: a warning while the agent answers"; fi
export WINDOWS_AGENT=1
must_stop "WSL, locked: fetch" "the SSH agent on Windows offers no key" git ls-remote git@example.invalid:a/b
must_stop "WSL, locked: commit" "1Password: no signature" commit

echo "[ok] off changes nothing; on signs and connects through the agent"
echo "[ok] a missing, empty, or refusing agent gives a clear message and no unsigned commit"
echo "[ok] WSL uses the programs of Windows"
