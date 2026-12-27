#!/bin/sh
# Try out a built system or Home Manager generation without activating it: every
# command below must run, and every Mac app must still have an intact code signature.
#   sh scripts/verify_nix_build.sh [./result]
#   sh scripts/verify_nix_build.sh --changed ./result   (only what is in there)
set -eu

CHANGED=0
if [ "${1:-}" = --changed ]; then
  CHANGED=1
  shift
fi

SYSTEM="$(CDPATH='' cd -- "${1:-./result}" && pwd -P)"
BIN="$SYSTEM/sw/bin"
[ -d "$BIN" ] || BIN="$SYSTEM/home-path/bin"
WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-nix-build.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM
FAIL=0

# macOS has no `timeout`, and NixOS no /usr/bin/perl.
limit() {
  if [ -x /usr/bin/perl ]; then
    /usr/bin/perl -e 'alarm shift; exec @ARGV or die' "$@"
  else
    /run/current-system/sw/bin/timeout "$@"
  fi
}

{
  cat << 'EOF'
aiand --version
apm --version
aws --version
bun --version
cf --version
deno --version
duckdb --version
dune --version
ffmpeg -version
fish --version
gcloud --version
gh --version
git --version
go version
gsutil version
higgsfield --version
java -version
jq --version
just --version
kotlin -version
mise --version
nvim --version
node --version
npm --version
ntn --version
opencli --version
pg_dump --version
playwright-cli --version
pnpm --version
portless --version
postgres --version
psql --version
python3 --version
python3.15 --version
qn --version
ruby --version
rustup --version
substreams --version
terraform --version
uv --version
wrangler --version
EOF
  # Tools for Apple's apps, and the vendor tools in nix/apps.nix.
  if [ "$(uname)" = Darwin ]; then
    cat << 'EOF'
adb --version
agy --version
memo --version
ngrok --version
remindctl --version
session-manager-plugin --version
EOF
  fi
} > "$WORK_DIR/commands"

# `command arguments`, run with an empty HOME and only this system on PATH.
while read -r name args; do
  if [ "$CHANGED" -eq 1 ] && [ ! -e "$BIN/$name" ]; then continue; fi
  # shellcheck disable=SC2086 # args is a word list
  if (
    cd "$WORK_DIR"
    limit 90 env -i HOME="$WORK_DIR" TMPDIR="$WORK_DIR" LANG=en_US.UTF-8 CI=1 PATH="$BIN:/usr/bin:/bin:/usr/sbin:/sbin" \
      "$BIN/$name" $args
  ) > "$WORK_DIR/out" 2>&1 < /dev/null; then
    printf '[ok] %s: %s\n' "$name" "$(sed '/^[[:space:]]*$/d' "$WORK_DIR/out" | head -n 1 | cut -c 1-100)"
  else
    printf '[fail] %s %s\n' "$name" "$args" >&2
    head -n 15 "$WORK_DIR/out" >&2
    FAIL=1
  fi
done < "$WORK_DIR/commands"

# The system command must run the user's CLI and forward arguments with spaces.
mkdir -p "$WORK_DIR/.local/bin"
for name in claude codex; do
  if [ "$CHANGED" -eq 1 ] && [ ! -e "$BIN/$name" ]; then continue; fi
  printf '%s\n' '#!/bin/sh' 'printf "%s\n" "$#:$1"' > "$WORK_DIR/.local/bin/$name"
  chmod +x "$WORK_DIR/.local/bin/$name"
  if [ "$(HOME="$WORK_DIR" "$BIN/$name" 'forwarded argument')" = '1:forwarded argument' ]; then
    echo "[ok] $name: forwards to the user-installed CLI"
  else
    echo "[fail] $name: did not run the user-installed CLI" >&2
    FAIL=1
  fi
done

[ "$(uname)" = Darwin ] || exit "$FAIL"

for command in darwin-rebuild darwin-uninstaller screenresolution; do
  if [ "$CHANGED" -eq 0 ] && [ ! -x "$BIN/$command" ]; then
    echo "[fail] $command is missing" >&2
    FAIL=1
  fi
done

# A broken signature stops the app from opening or loses its permissions.
for app in "$SYSTEM"/Applications/*.app; do
  [ -e "$app" ] || continue
  name="$(basename "$app")"
  if /usr/bin/codesign --verify --deep --strict "$app" 2> "$WORK_DIR/out"; then
    team="$(/usr/bin/codesign -dv "$app" 2>&1 | sed -n 's/^TeamIdentifier=//p')"
    echo "[ok] $name: signed by $team"
  else
    echo "[fail] $name: $(head -n 1 "$WORK_DIR/out")" >&2
    FAIL=1
  fi
done

exit "$FAIL"
