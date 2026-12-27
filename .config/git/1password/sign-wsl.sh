#!/bin/sh
# Git in WSL runs this in place of ssh-keygen. Only signing needs 1Password.
set -u

case " $* " in
  *" -Y sign "*) ;;
  *) exec ssh-keygen "$@" ;;
esac

if ! command -v op-ssh-sign-wsl.exe > /dev/null; then
  echo "1Password: op-ssh-sign-wsl.exe not found. Install 1Password on Windows and open a new terminal." >&2
  exit 1
fi
op-ssh-sign-wsl.exe "$@" || {
  echo "1Password: no signature. Unlock 1Password on Windows, allow the request, and commit again." >&2
  exit 1
}
