#!/usr/bin/env bash
# use-1password <git|ssh> [argument]...
case "${1:-}" in
  git | ssh) ;;
  *)
    echo "Usage: use-1password <git|ssh> [argument]..." >&2; exit 2
    ;;
esac

switch="$HOME/.config/dotfiles-private/1password.gitconfig"
if [ -n "${DOTFILES_ONEPASSWORD_GIT_PID:-}${DOTFILES_ONEPASSWORD_IN_HOOK:-}" ] || ! { [ -t 0 ] && [ -t 1 ] && [ -t 2 ] && [ -f "$switch" ]; }; then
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
if [ $# -gt 0 ] && [ -n "$key" ]; then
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
  unsupported() {
    echo "1Password: $* Use plain git to keep your existing signing settings." >&2
    exit 2
  }
  case "$1" in
    commit) sign=start ;;
    pull) unsupported 'For 1Password, run use-1password git fetch, then merge or rebase separately.' ;;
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
      if [ "$1" = am ] && [ "$sign" = resume ]; then sign=; fi
      ;;
  esac

  if [ "$1" = rebase ] && [ -n "$sign" ]; then
    if [ "$(config rebase.backend)" = apply ] ||
      [ -d "$(git "${globals[@]}" rev-parse --path-format=absolute --git-path rebase-apply)" ]; then
      unsupported '1Password rebase signing needs the merge backend.'
    fi
    for argument in "${@:2}"; do
      case "$argument" in
        --) break ;;
        --apply | --whitespace* | -C*) unsupported '1Password rebase signing needs the merge backend.' ;;
        --interactive | -i | --exec | --exec=* | -x*) unsupported 'Interactive rebase and rebase --exec are outside the signing switch.' ;;
      esac
    done
  fi

  if [ -n "$sign" ]; then
    # Command-line Git config is inherited. Redirect file-based hooks through a
    # launcher that removes only this invocation's config before running them.
    # Configured hook commands would bypass the launcher.
    config --get-regexp '^hook\..*\.command$' > /dev/null
    if [ "$?" != 1 ]; then unsupported 'Signing with configured Git hook commands is unsupported.'; fi
    hooks="$(git "${globals[@]}" rev-parse --path-format=absolute --git-path hooks)" || exit 1
    scratch="$(mktemp -d /tmp/dotfiles-1password.XXXXXXXX)" || exit 1
    trap 'rm -rf -- "$scratch"' EXIT
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    mkdir "$scratch/hooks" || exit 1
    for hook in "$hooks"/*; do
      [ -f "$hook" ] && [ -x "$hook" ] || continue
      ln -s "$here/hook.sh" "$scratch/hooks/${hook##*/}" || exit 1
    done
    overrides="$scratch/gitconfig"
    git config --file "$overrides" gpg.format ssh &&
      git config --file "$overrides" gpg.ssh.program "$here/sign.sh" &&
      git config --file "$overrides" core.hooksPath "$scratch/hooks" || exit 1
    if [ "$sign" = start ]; then
      subcommand="$1"
      shift
      if [ "$subcommand" = rebase ]; then set -- --merge "$@"; fi
      set -- "$subcommand" "-S$key" "$@"
    fi
    DOTFILES_ONEPASSWORD_CONFIG="$overrides" DOTFILES_ONEPASSWORD_HOOK_DIR="$hooks" "$BASH" -c '
      export DOTFILES_ONEPASSWORD_GIT_PID=$$
      exec git "$@"
    ' git "${globals[@]}" -c "include.path=$overrides" "$@"
    exit $?
  fi
fi

# GIT_SSH is below core.sshCommand in Git's precedence and does not set a
# variant. Git in hooks and submodules keeps its own command and variant.
case "${1:-}" in
  clone | fetch | push | ls-remote)
    variant="${GIT_SSH_VARIANT:-$(config ssh.variant)}"
    if [ -z "${GIT_SSH:-}${GIT_SSH_COMMAND:-}" ] && [ -z "$(config core.sshCommand)" ]; then
      case "$variant" in
        "" | auto | ssh)
          export DOTFILES_ONEPASSWORD_GIT_PID=$$
          export GIT_SSH="$here/ssh.sh"
          ;;
      esac
    fi
    ;;
esac
exec git "${globals[@]}" "$@"
