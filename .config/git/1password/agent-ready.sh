#!/bin/sh
# Succeeds when 1Password's SSH agent answers and offers a key. Otherwise says why
# not, and SSH goes on with what it uses without 1Password.
# With `socket` it only prints where the agent listens.
set -u

case "$(uname)" in
  Darwin) socket="$HOME/Library/Group Containers/2BUA8C4S2C.com.1password/t/agent.sock" ;;
  *) socket="$HOME/.1password/agent.sock" ;;
esac
if [ "${1:-}" = socket ]; then
  echo "$socket"
  exit
fi

SSH_AUTH_SOCK="$socket" ssh-add -l > /dev/null 2>&1
case $? in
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
