#!/usr/bin/env bash
# use-1password <git|ssh> [argument]...
case "${1:-}" in
  git | ssh) ;;
  *)
    echo "Usage: use-1password <git|ssh> [argument]..." >&2; exit 2
    ;;
esac

switch="$HOME/.config/dotfiles-private/1password.gitconfig"
if ! { [ -t 0 ] && [ -t 1 ] && [ -t 2 ] && [ -f "$switch" ]; }; then
  exec "$@"
fi

here="$(cd "$(dirname "$0")" && pwd)"
if [ "$1" = ssh ]; then
  shift
  exec "$here/ssh.sh" "$@"
fi
shift

# git [global option]... <subcommand> [argument]...
globals=()
while [ $# -gt 0 ]; do
  case "$1" in
    -C | -c | --git-dir | --work-tree | --namespace | --config-env | --attr-source)
      globals+=("$1")
      shift
      ;;
    -*) ;;
    *) break ;;
  esac
  [ $# -gt 0 ] || break
  globals+=("$1")
  shift
done
config() { git "${globals[@]}" config "$@" 2> /dev/null; }

# Git hands its settings to hooks and to what they start. So the signature is an
# option of this one command and not a setting.
key="$(git config --file "$switch" --no-includes user.signingKey)"
if [ $# -gt 0 ] && [ -n "$key" ] && [ "$(config --bool commit.gpgSign)" != true ]; then
  alias="$(config "alias.$1")"
  case "$alias" in
    "" | '!'* | *[\"\'\\]*) ;;
    *)
      read -ra words <<< "$alias"
      shift
      set -- "${words[@]}" "$@"
      ;;
  esac
  sign=
  case "$1" in
    commit | pull) sign=start ;;
    merge)
      case "${2:-}" in
        --abort | --quit) ;;
        *)
          if [ "$#" = 2 ] && [ "$2" = --continue ]; then set -- commit; fi
          sign=start
          ;;
      esac
      ;;
    am | rebase | cherry-pick | revert)
      sign=start
      for argument in "${@:2}"; do
        case "$argument" in
          --continue | --skip)
            sign=resume
            break
            ;;
          --abort | --quit | --edit-todo | --show-current-patch | --show-current-patch=*)
            sign=
            break
            ;;
          --) break ;;
        esac
      done
      ;;
  esac
  # Resume with the SSH signer for a signing request the sequencer already saved.
  if [ -n "$sign" ]; then
    globals+=(-c gpg.format=ssh -c "gpg.ssh.program=$here/sign.sh" -c "onepassword.caller=$$")
  fi
  if [ "$sign" = start ]; then
    subcommand="$1"
    shift
    set -- "$subcommand" "-S$key" "$@"
  fi
fi

# Limit the SSH override to commands that open a direct Git connection.
case "${1:-}" in
  clone | fetch | push | ls-remote)
    if [ -z "${GIT_SSH:-}${GIT_SSH_COMMAND:-}" ] && [ -z "$(config core.sshCommand)" ]; then
      printf -v quoted_here "'%s'" "${here//\'/\'\\\'\'}"
      globals+=(-c "core.sshCommand=exec $quoted_here/ssh.sh --from $$" -c ssh.variant=ssh)
    fi
    ;;
esac
exec git "${globals[@]}" "$@"
