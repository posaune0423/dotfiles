#!/bin/sh
# Run every command from standard input, one per line, all at the same time.
# Blank lines and lines that start with # are skipped. A failed command prints
# its output at the end, and the exit status is 1.
set -eu

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-checks.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM

count=0
while IFS= read -r command || [ -n "$command" ]; do
  case "$command" in
    '' | '#'*) continue ;;
  esac
  count=$((count + 1))
  (
    start="$(date +%s)"
    if sh -c "$command" > "$WORK_DIR/log.$count" 2>&1 < /dev/null; then
      result=ok
    else
      result=fail
      printf '%s\n' "$command" > "$WORK_DIR/failed.$count"
    fi
    echo "[$result] $command ($(($(date +%s) - start))s)"
  ) &
done
wait

if [ "$count" -eq 0 ]; then
  echo "[fail] no checks to run" >&2
  exit 1
fi

status=0
for failed in "$WORK_DIR"/failed.*; do
  [ -e "$failed" ] || continue
  status=1
  printf '\n==> %s\n' "$(cat "$failed")" >&2
  cat "$WORK_DIR/log.${failed##*.}" >&2
done
exit "$status"
