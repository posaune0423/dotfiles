#!/bin/sh
# Write the git hooks that start lefthook, for one clone and all its worktrees.
#   sh scripts/install-git-hooks.sh [<clone>]
# `just apply` runs it. A hook from somebody else stays as it is.
set -eu

clone="${1:-$(cd "$(dirname -- "$0")/.." && pwd)}"
mark="# Written by scripts/install-git-hooks.sh of the dotfiles."
hooks="$(git -C "$clone" rev-parse --path-format=absolute --git-common-dir)/hooks"

used="$(git -C "$clone" rev-parse --path-format=absolute --git-path hooks)"
if [ "$used" != "$hooks" ]; then
  echo "git hooks: core.hooksPath points somewhere else, so git ignores the hooks of $clone" >&2
fi

mkdir -p "$hooks"
for pair in pre-commit:before-commit pre-push:before-push; do
  hook="$hooks/${pair%%:*}"
  if { [ -e "$hook" ] || [ -L "$hook" ]; } && ! grep -qxF "$mark" "$hook"; then
    echo "git hooks: left $hook alone, it is not from the dotfiles" >&2
    continue
  fi
  new="$(mktemp "$hooks/.new.XXXXXX")"
  cat > "$new" << EOF
#!/bin/sh
$mark
# Git starts it in the top folder of the worktree. Old branches have no lefthook.yml.
[ -f lefthook.yml ] || exit 0
PATH="/run/current-system/sw/bin:\$PATH"
export PATH
if ! command -v lefthook > /dev/null; then
  echo "git hooks: lefthook is not installed, so only CI checks this. \\\`just apply\\\` installs it." >&2
  exit 0
fi
exec lefthook run ${pair#*:} --no-auto-install "\$@"
EOF
  chmod 755 "$new"
  mv -f "$new" "$hook"
done
