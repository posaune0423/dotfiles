#!/bin/sh
# List files outside this repository that name a mise shim or install path.
# They break when mise's data folder goes away, so this must print nothing
# before that step of docs/nix-migration.md. It prints file names and the
# matching path only, because some of these files also hold secrets.
#
# Extra folders to search can be passed as arguments, relative to $HOME.
set -eu

cd "${SEARCH_HOME:-$HOME}"

search() {
  [ -e "$1" ] || return 0
  # -r, not -R: following ~/.config links would search the dotfiles clone.
  grep -rIoE --exclude='*.log' --exclude='*.jsonl' --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=.backup --exclude-dir=drafts --exclude-dir=logs --exclude-dir=.state \
    '\.local/share/mise/(shims|installs)[A-Za-z0-9_./@+-]*' "$1" /dev/null 2> /dev/null || true
}

FOUND="$(
  for root in Library/LaunchAgents .orca/bots .openclaw/service-env .local/bin .config \
    .claude/settings.json .claude/hooks .codex/config.toml .codex/hooks.json "$@"; do
    search "$root"
  done | sort -u
  # Prompts of scheduled agents are in the Orca database, not in a file.
  if command -v "${ORCA:-orca}" > /dev/null 2>&1; then
    "${ORCA:-orca}" automations list --json 2> /dev/null |
      grep -oE '\.local/share/mise/(shims|installs)[A-Za-z0-9_./@+-]*' |
      sort | uniq -c | sed 's/^ */Orca automations, times /' || true
  fi
)"

if [ -n "$FOUND" ]; then
  printf '%s\n' "$FOUND"
  exit 1
fi
echo "[ok] nothing outside this repository names a mise path"
