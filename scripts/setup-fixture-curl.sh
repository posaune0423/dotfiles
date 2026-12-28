#!/bin/sh
# PATH stand-in for the unpublished release URL in Mac and Linux setup tests.
set -eu
url=
destination=
previous=
for arg; do
  if [ "$previous" = -o ]; then destination="$arg"; fi
  case "$arg" in https://*) url="$arg" ;; esac
  previous="$arg"
done
case "$url" in
  https://github.com/posaune0423/dotfiles/releases/latest/download/install.sh)
    cat "$SETUP_FIXTURE_ASSETS/install.sh"
    ;;
  https://raw.githubusercontent.com/posaune0423/dotfiles/"${SETUP_FIXTURE_REVISION:-}"/scripts/install-unix.sh)
    git --git-dir "$SETUP_FIXTURE_GIT_DIR" show "$SETUP_FIXTURE_REVISION:scripts/install-unix.sh" > "$destination"
    ;;
  *) exec /usr/bin/curl "$@" ;;
esac
