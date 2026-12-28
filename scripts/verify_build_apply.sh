#!/bin/sh
# Check scripts/build.sh and scripts/apply.sh in a throwaway folder: only a
# build that passed its tests may be applied. `nix` and `sudo` are stubs.
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-build-apply.XXXXXX")"
TEST_ROOT="$(cd "$TEST_ROOT" && pwd -P)"
trap 'rm -rf "$TEST_ROOT"' EXIT HUP INT TERM
export TEST_ROOT

fail() {
  echo "[fail] $*" >&2
  exit 1
}

mkdir -p "$TEST_ROOT/bin" "$TEST_ROOT/repo/scripts" "$TEST_ROOT/one" "$TEST_ROOT/two" "$TEST_ROOT/run"
export HOME="$TEST_ROOT/home"
unset MISE_DATA_DIR
for build in one two; do
  cat > "$TEST_ROOT/$build/activate" << 'STUB'
#!/bin/sh
set -eu
[ "${ACTIVATE_STATUS:-0}" -eq 0 ] || exit "$ACTIVATE_STATUS"
ln -sfn "$(dirname "$0")" "$TEST_ROOT/run/current-system"
STUB
  chmod +x "$TEST_ROOT/$build/activate"
done
cp "$REPO_ROOT/scripts/build.sh" "$REPO_ROOT/scripts/apply.sh" "$REPO_ROOT/scripts/run-checks.sh" \
  "$REPO_ROOT/scripts/agent-clis.sh" "$TEST_ROOT/repo/scripts/"
# Each test passes unless its name is in $TEST_ROOT/broken.
for check in build shell_env links apps; do
  printf '#!/bin/sh\n! grep -qx %s "$TEST_ROOT/broken"\n' "$check" > "$TEST_ROOT/repo/scripts/verify_nix_$check.sh"
done
cat > "$TEST_ROOT/bin/nix" << 'STUB'
#!/bin/sh
[ "$1" = build ] || exit 0
[ -s "$TEST_ROOT/next" ] || exit 1
ln -sfn "$(cat "$TEST_ROOT/next")" result
STUB
cat > "$TEST_ROOT/bin/sudo" << 'STUB'
#!/bin/sh
set -eu
echo "$*" >> "$TEST_ROOT/sudo"
case "$1" in
  "$TEST_ROOT"/*/activate) exec "$@" ;;
  "$TEST_ROOT"/one/bin/switch-to-configuration) ;;
  nix-env)
    [ "$#" -eq 5 ] && [ "$2 $3 $4" = '-p /nix/var/nix/profiles/system --set' ] || exit 97
    [ "${PROFILE_STATUS:-0}" -eq 0 ] || exit "$PROFILE_STATUS"
    ln -sfn "$5" "$TEST_ROOT/system"
    ;;
  *) exit 97 ;;
esac
STUB
chmod +x "$TEST_ROOT/bin/nix" "$TEST_ROOT/bin/sudo"
PATH="$TEST_ROOT/bin:/usr/bin:/bin:/usr/sbin:/sbin"
cd "$TEST_ROOT/repo"

build() { sh scripts/build.sh > /dev/null 2>&1; }
refused() {
  description="$1"
  shift
  : > "$TEST_ROOT/sudo"
  if sh scripts/apply.sh "$@" > /dev/null 2>&1; then fail "applied $description"; fi
  [ ! -s "$TEST_ROOT/sudo" ] || fail "sudo ran for $description"
}

: > "$TEST_ROOT/broken"
refused "a missing build"

echo "$TEST_ROOT/one" > "$TEST_ROOT/next"
build || fail "a good build failed"
refused "a tested build with no native agent CLIs"

mkdir -p "$HOME/.local/bin" "$HOME/.local/share" "$TEST_ROOT/cli-data/claude/versions" \
  "$TEST_ROOT/cli-data/codex/packages/standalone/releases/sample/bin"
ln -s "$TEST_ROOT/cli-data/claude" "$HOME/.local/share/claude"
ln -s "$TEST_ROOT/cli-data/codex" "$HOME/.codex"
claude="$HOME/.local/share/claude/versions/sample"
codex="$HOME/.codex/packages/standalone/releases/sample/bin/codex"
ln -s "$claude" "$HOME/.local/bin/claude"
ln -s "$codex" "$HOME/.local/bin/codex"
printf '#!/bin/sh\nexit 0\n' > "$claude"
printf '#!/bin/sh\nexit 1\n' > "$codex"
chmod +x "$claude" "$codex"
refused "a native Codex that cannot start"
refused "a native Codex that cannot start even with a passing pre-apply check" true
printf '#!/bin/sh\nexit 0\n' > "$codex"
sh scripts/agent-clis.sh --install > /dev/null || fail "a working CLI under a symlinked directory was refused"

mkdir -p "$HOME/.local/share/mise/shims"
ln -s /nonexistent/mise "$HOME/.local/share/mise/shims/codex"
refused "an obsolete Codex shim"
mv "$HOME/.local/share/mise/shims/codex" "$TEST_ROOT/saved-shim"
: > "$TEST_ROOT/sudo"
sh scripts/apply.sh > /dev/null || fail "a tested build was refused"
one="$(readlink -f "$TEST_ROOT/one")"
[ "$(head -n 1 "$TEST_ROOT/sudo")" = "$one/activate" ] || fail "the tested build was not activated first"
[ "$(tail -n 1 "$TEST_ROOT/sudo")" = "nix-env -p /nix/var/nix/profiles/system --set $one" ] || fail "the activated build was not recorded"

: > "$TEST_ROOT/sudo"
if ACTIVATE_STATUS=9 sh scripts/apply.sh > /dev/null 2> "$TEST_ROOT/error"; then fail "a failed activation succeeded"; fi
[ "$(cat "$TEST_ROOT/sudo")" = "$one/activate" ] || fail "a failed activation changed the system profile"
if grep -q 'only recording the system profile failed' "$TEST_ROOT/error"; then fail "activation failure was reported as a recording failure"; fi

two="$(readlink -f "$TEST_ROOT/two")"
ln -sfn "$two" "$TEST_ROOT/run/current-system"
ln -sfn "$two" "$TEST_ROOT/system"
: > "$TEST_ROOT/sudo"
status=0
PROFILE_STATUS=73 sh scripts/apply.sh > /dev/null 2> "$TEST_ROOT/error" || status=$?
[ "$status" -eq 1 ] || fail "a failed profile record did not stop apply with exit 1"
[ "$(readlink "$TEST_ROOT/run/current-system")" = "$one" ] || fail "the build did not become current before the record failed"
[ "$(readlink "$TEST_ROOT/system")" = "$two" ] || fail "the failed record changed the profile"
expected="$(printf '%s/activate\nnix-env -p /nix/var/nix/profiles/system --set %s\n' "$one" "$one")"
[ "$(cat "$TEST_ROOT/sudo")" = "$expected" ] || fail "apply retried activation or recording after the failed record"
for detail in \
  'activate exited 0 and updated /run/current-system; only recording the system profile failed' \
  "Activated build (passed checks): $one" \
  '/nix/var/nix/profiles/system-*-link' \
  'nix-env -p /nix/var/nix/profiles/system --list-generations' \
  '/run/current-system still resolves to that build' \
  'the expected settings and services are active' \
  'Resolve the recording error' \
  'concurrent apply, rollback, or newer generation' \
  'Rerunning just apply runs activation steps again'; do
  grep -qF "$detail" "$TEST_ROOT/error" || fail "recording failure guidance omitted: $detail"
done

mv "$HOME/.local/bin/codex" "$TEST_ROOT/saved-codex"
mkdir "$TEST_ROOT/one/bin"
cp "$TEST_ROOT/one/activate" "$TEST_ROOT/one/bin/switch-to-configuration"
sh scripts/apply.sh > /dev/null || fail "a tested NixOS build was refused"
[ "$(tail -n 1 "$TEST_ROOT/sudo")" = "$one/bin/switch-to-configuration switch" ] || fail "NixOS was not switched"
rm -r "$TEST_ROOT/one/bin"

: > "$TEST_ROOT/sudo"
mkdir "$TEST_ROOT/one/home-path"
printf '#!/bin/sh\n: > "$TEST_ROOT/home-activated"\n' > "$TEST_ROOT/one/activate"
sh scripts/apply.sh > /dev/null || fail "a tested home folder was refused"
[ -e "$TEST_ROOT/home-activated" ] || fail "the home folder was not activated"
[ ! -s "$TEST_ROOT/sudo" ] || fail "sudo ran for a home folder"
rmdir "$TEST_ROOT/one/home-path"
mv "$TEST_ROOT/saved-codex" "$HOME/.local/bin/codex"

: > "$TEST_ROOT/sudo"
if sh scripts/apply.sh false > /dev/null 2>&1; then fail "applied although the drift check said no"; fi
[ ! -s "$TEST_ROOT/sudo" ] || fail "sudo ran although the drift check said no"
# The check reads the build that gets activated, also when ./result moves meanwhile.
cat > "$TEST_ROOT/bin/moves-result" << 'STUB'
#!/bin/sh
echo "$*" > "$TEST_ROOT/checked"
ln -sfn "$TEST_ROOT/two" result
STUB
chmod +x "$TEST_ROOT/bin/moves-result"
sh scripts/apply.sh moves-result --host x > /dev/null || fail "refused although the drift check passed"
[ "$(cat "$TEST_ROOT/checked")" = "--host x --before-apply $one" ] || fail "the drift check read another build"
[ "$(head -n 1 "$TEST_ROOT/sudo")" = "$one/activate" ] || fail "activated another build than the checked one"

for check in build shell_env links apps; do
  echo "$check" > "$TEST_ROOT/broken"
  if build; then fail "build passed although verify_nix_$check.sh failed"; fi
  refused "a build that failed verify_nix_$check.sh"
done

# A newer ./result that build.sh did not test.
: > "$TEST_ROOT/broken"
build || fail "a good build failed"
ln -sfn "$TEST_ROOT/two" result
refused "a build that was not tested"

: > "$TEST_ROOT/next"
if build; then fail "build passed although nix failed"; fi
refused "the old result after a failed build"
echo "[ok] only a tested build with working, unshadowed native agent CLIs can be applied"
