#!/bin/sh
# Git runs this in place of ssh-keygen when by-hand.sh asks for a signature.
# Only signing needs 1Password.
set -u

here="$(dirname "$0")"
case " $* " in
  *" -Y sign "*) ;;
  *) exec ssh-keygen "$@" ;;
esac

caller="$(git config --get onepassword.caller 2> /dev/null)"
if [ "$PPID" != "$caller" ]; then
  plain="$(git config --get-all gpg.ssh.program 2> /dev/null | sed '$d' | tail -n 1)"
  exec "${plain:-ssh-keygen}" "$@"
fi

"$here/agent-ready.sh" || {
  echo "Nothing was committed. Without a signature: git commit --no-gpg-sign" >&2
  exit 1
}
if [ -n "${WSL_DISTRO_NAME:-}" ]; then
  op-ssh-sign-wsl.exe "$@"
else
  SSH_AUTH_SOCK="$("$here/agent-ready.sh" socket)" ssh-keygen "$@"
fi || {
  echo "1Password: no signature. Unlock 1Password, allow the request, and commit again." >&2
  exit 1
}
