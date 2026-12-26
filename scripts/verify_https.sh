#!/bin/sh
# Make a real HTTPS request with python3, node, curl, and git in a login shell of
# zsh, fish, and bash, on a machine that is set up. A tool can print its version
# and still find no certificates.
#   sh scripts/verify_https.sh
set -eu

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-https.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM
FAIL=0

# A file, so that no shell has to quote it. It takes PATH and the variables for
# certificates from the shell that starts it.
cat > "$WORK_DIR/request" << 'EOF'
set -u
url=https://cache.nixos.org/nix-cache-info
case "$1" in
  python3) python3 -c 'import sys, urllib.request; urllib.request.urlopen(sys.argv[1], timeout=30).read()' "$url" ;;
  node) node -e 'fetch(process.argv[1]).then((r) => process.exit(r.ok ? 0 : 1), (e) => { console.error(e.cause ?? e); process.exit(1); })' "$url" ;;
  curl) curl --fail --silent --show-error --max-time 30 --output /dev/null "$url" ;;
  git) GIT_TERMINAL_PROMPT=0 git ls-remote --quiet https://github.com/posaune0423/dotfiles.git HEAD > /dev/null ;;
esac || exit 1
command -v "$1"
EOF

# As a terminal or SSH starts it: with nothing inherited.
for shell in zsh fish bash; do
  for tool in python3 node curl git; do
    if env -i HOME="$HOME" USER="$(id -un)" TERM=xterm-256color PATH="${VERIFY_PATH:-/usr/local/bin:/usr/bin:/bin}" \
      "$(command -v "$shell")" -l -c "sh $WORK_DIR/request $tool" > "$WORK_DIR/out" 2> "$WORK_DIR/err" < /dev/null; then
      echo "[ok] $shell: $(tail -n 1 "$WORK_DIR/out") made an HTTPS request"
    else
      echo "[fail] $shell: $tool cannot make an HTTPS request" >&2
      tail -n 5 "$WORK_DIR/err" >&2
      FAIL=1
    fi
  done
done
exit "$FAIL"
