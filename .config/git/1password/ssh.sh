#!/bin/sh
# ssh.sh [--from <pid>] [argument]...: ssh with the keys in 1Password. Only by-hand.sh
# starts it. ~/.ssh/config still decides, also about another agent.
set -u

here="$(dirname "$0")"
if [ "${1:-}" = --from ]; then
  from="$2"
  shift 2
  # Git passes -c settings to children. A hook can exec Git, so checking for
  # only Git in the ancestry would let that hook reach the agent.
  if [ "$PPID" != "$from" ]; then
    # Git clears command-line settings for transport subprocesses. Honor an
    # SSH command from the child's own repository before falling back to ssh.
    plain="$(
      unset GIT_CONFIG_PARAMETERS
      git config --get core.sshCommand 2> /dev/null
    )"
    if [ -n "$plain" ]; then exec sh -c "$plain \"\$@\"" "$plain" "$@"; fi
    exec "${GIT_SSH:-ssh}" "$@"
  fi
fi

"$here/agent-ready.sh" || exec ssh "$@"
if [ -n "${WSL_DISTRO_NAME:-}" ]; then exec ssh.exe "$@"; fi
SSH_AUTH_SOCK="$("$here/agent-ready.sh" socket)" exec ssh "$@"
