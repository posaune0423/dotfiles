#!/bin/sh
# Git in WSL connects with the SSH of Windows, which reaches 1Password there.
set -u

if ! command -v ssh.exe > /dev/null; then
  echo "1Password: ssh.exe not found. Add the OpenSSH client in the optional features of Windows." >&2
  exit 1
fi
if ! ssh-add.exe -l > /dev/null 2>&1; then
  echo "1Password: the SSH agent on Windows offers no key. Unlock 1Password and turn on Settings > Developer > Use the SSH Agent." >&2
fi
exec ssh.exe "$@"
