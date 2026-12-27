#!/bin/sh
# Git runs this in place of ssh-keygen. Only signing needs 1Password.
set -u

here="$(dirname "$0")"
case " $* " in
  *" -Y sign "*) ;;
  *) exec ssh-keygen "$@" ;;
esac

"$here/agent-ready.sh" || exit 1
SSH_AUTH_SOCK="$("$here/agent-ready.sh" socket)" ssh-keygen "$@" || {
  echo "1Password: no signature. Unlock 1Password, allow the request, and commit again." >&2
  exit 1
}
