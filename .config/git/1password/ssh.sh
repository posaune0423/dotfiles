#!/bin/sh
# Only the opted-in Git process's SSH transport uses 1Password.
set -u

here="$(dirname "$0")"
if [ -n "${DOTFILES_ONEPASSWORD_GIT_PID:-}" ]; then
  if [ "$PPID" != "$DOTFILES_ONEPASSWORD_GIT_PID" ]; then exec ssh "$@"; fi
  # Git probes unknown GIT_SSH executables with OpenSSH's config-only mode.
  if [ "${1:-}" = -G ]; then exec ssh "$@"; fi
fi

"$here/agent-ready.sh" || exec ssh "$@"
if [ -n "${WSL_DISTRO_NAME:-}" ]; then exec ssh.exe "$@"; fi
SSH_AUTH_SOCK="$("$here/agent-ready.sh" socket)" exec ssh "$@"
