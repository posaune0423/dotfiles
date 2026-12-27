#!/bin/sh
# Git quotes -c as a name/value pair and appends it to GIT_CONFIG_PARAMETERS.
# Keep all preceding options from the caller. If Git did not pass our include
# as expected, stop the hook before it can run with the signing overrides.
set -eu
entry="'include.path'='$DOTFILES_ONEPASSWORD_CONFIG'"
parameters="${GIT_CONFIG_PARAMETERS:-}"
case "$parameters" in
  "$entry" | " $entry") unset GIT_CONFIG_PARAMETERS ;;
  *" $entry") export GIT_CONFIG_PARAMETERS="${parameters%" $entry"}" ;;
  *)
    echo "1Password: could not restore the Git hook configuration." >&2
    exit 1
    ;;
esac
hook="$DOTFILES_ONEPASSWORD_HOOK_DIR/${0##*/}"
unset DOTFILES_ONEPASSWORD_CONFIG DOTFILES_ONEPASSWORD_GIT_PID DOTFILES_ONEPASSWORD_HOOK_DIR
export DOTFILES_ONEPASSWORD_IN_HOOK=1
exec "$hook" "$@"
