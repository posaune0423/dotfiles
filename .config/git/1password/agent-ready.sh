#!/bin/sh
# Succeeds when 1Password's SSH agent answers and offers a key. Otherwise says why
# not. With `socket` it only prints where the agent listens.
set -u

case "$(uname)" in
  Darwin) socket="$HOME/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock" ;;
  *) socket="$HOME/.1password/agent.sock" ;;
esac
if [ "${1:-}" = socket ]; then
  echo "$socket"
  exit
fi

# WSL has no agent of its own: it uses 1Password on Windows.
list=ssh-add
if [ -n "${WSL_DISTRO_NAME:-}" ]; then list=ssh-add.exe; fi

# Git shows what this prints only at the end, so the hint goes to the terminal.
(
  sleep 3 > /dev/null 2>&1
  echo "1Password: waiting for an answer. Unlock 1Password, or stop with Ctrl-C." > /dev/tty
) 2> /dev/null &
hint=$!
SSH_AUTH_SOCK="$socket" "$list" -l > /dev/null 2>&1
answer=$?
kill "$hint" 2> /dev/null
case $answer in
  0) ;;
  1)
    echo "1Password: the SSH agent offers no key. Unlock 1Password, and check that agent.toml names the vault." >&2
    exit 1
    ;;
  *)
    echo "1Password: the SSH agent does not answer. Start 1Password and turn on Settings > Developer > Use the SSH Agent." >&2
    exit 1
    ;;
esac
