#!/bin/sh
{
  set -eu

  main() {
    revision='@DOTFILES_REVISION@'
    dotfiles_tree='@DOTFILES_TREE_SHA256@'
    agents_revision='@DOTAGENTS_REVISION@'
    agents_tree='@DOTAGENTS_TREE_SHA256@'
    expected='@UNIX_SHA256@'
    if ! printf '%s\n' "$revision" | grep -qxE '[0-9a-f]{40}'; then
      echo '[fail] use the install.sh asset from a verified dotfiles release' >&2
      return 1
    fi
    if [ "$#" -ne 0 ]; then
      echo '[fail] the release entry takes no arguments' >&2
      return 1
    fi

    work="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-setup.XXXXXX")"
    trap 'rm -rf -- "$work"' EXIT
    trap 'exit 1' HUP INT TERM
    curl -qfsSL --proto '=https' --proto-redir '=https' --retry 3 \
      "https://raw.githubusercontent.com/posaune0423/dotfiles/$revision/scripts/install-unix.sh" \
      -o "$work/install-unix.sh"
    if command -v sha256sum > /dev/null 2>&1; then
      hash="$(sha256sum "$work/install-unix.sh")"
    else
      hash="$(shasum -a 256 "$work/install-unix.sh")"
    fi
    if [ "${hash%% *}" != "$expected" ]; then
      echo '[fail] install-unix.sh has the wrong SHA-256' >&2
      return 1
    fi

    set -- --revision "$revision" --tree "$dotfiles_tree" --agents-revision "$agents_revision" --agents-tree "$agents_tree"
    if (: < /dev/tty) 2> /dev/null; then
      sh "$work/install-unix.sh" "$@" < /dev/tty
    else
      sh "$work/install-unix.sh" "$@" < /dev/null
    fi
  }

  main "$@"
  exit
}
