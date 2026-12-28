#!/bin/sh
# Exercise only the user check and user setup from a generated Darwin activate.
#   sh scripts/verify_nix_users.sh [generated activate]
set -eu

TEST_ROOT="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-nix-users.XXXXXX")"
trap 'rm -rf "$TEST_ROOT"' EXIT HUP INT TERM
fail() {
  printf >&2 '[fail] %s\n' "$*"; exit 1
}

if [ "$#" -eq 0 ]; then
  ACTIVATE="$TEST_ROOT/darwin-activate"
  nix eval --raw '.#darwinConfigurations.ci.config.system.activationScripts.script.text' > "$ACTIVATE"
else
  ACTIVATE="$1"
fi

if grep -En 'tccutil|SystemPolicyAppBundles|SystemPolicySysAdminFiles|\.DS_Store' "$ACTIVATE"; then
  fail "generated activate contains an old TCC reset or an app metadata write"
fi
if grep -E '^( +)?(cp |launchctl (load|unload) ).*org\.nixos\.activate-system\.plist' "$ACTIVATE"; then
  fail "generated activate updates the boot job without the coordinator"
fi
grep -Fq -- '--dotfiles-check|--dotfiles-apply|--dotfiles-boot)' "$ACTIVATE" ||
  fail "generated activate lacks the coordinated entry points"

mkdir "$TEST_ROOT/bin"
printf 'set -eo pipefail\n' > "$TEST_ROOT/activate"
awk '
  /^ensurePerms\(\) \{/ { checks = found_checks = 1 }
  /^if \[\[ "\$\{checkActivation/ { checks = 0 }
  /^echo "setting up users\.\.\."/ { users = found_users = 1 }
  /^echo "setting up \/Applications\/Nix Apps\.\.\."/ { users = 0; found_end = 1 }
  checks || users { print }
  END { if (!found_checks || !found_users || !found_end || checks || users) exit 1 }
' "$ACTIVATE" >> "$TEST_ROOT/activate" || fail "cannot find the generated user stages"
printf '%s\n' 'echo done > "$TEST_ROOT/completed"' >> "$TEST_ROOT/activate"

cat > "$TEST_ROOT/bin/mock" << 'STUB'
#!/bin/sh
set -eu
case "${0##*/}:$*" in
  'id:-u _nixbld2'|'id:_nixbld2')
    read -r state < "$TEST_ROOT/new"
    [ "$state" != missing ] || exit 1
    printf '%s\n' "$state"
    ;;
  'id:-u _nixbld'*) echo 999 ;;
  'id:-u nixbld1') echo 501 ;;
  'id:-u nixbld2')
    read -r state < "$TEST_ROOT/old"
    [ "$state" != missing ] || exit 1
    printf '%s\n' "$state"
    ;;
  'id:-u nixbld'*) exit 1 ;;
  'dscl:. -read /Users/nobody NFSHomeDirectory')
    echo read >> "$TEST_ROOT/events"
    [ "$DENIAL" != read ] || exit 11
    echo 'NFSHomeDirectory: /var/empty'
    ;;
  'dscl:. -change /Users/nobody NFSHomeDirectory /var/empty /var/empty')
    echo write >> "$TEST_ROOT/events"
    [ "$DENIAL" != write ] || exit 12
    ;;
  'sysadminctl:-addUser _nixbld2 -UID 352 -GID 350'*)
    echo create >> "$TEST_ROOT/events"
    echo 352 > "$TEST_ROOT/new"
    ;;
  'dscl:. -create /Users/_nixbld2 IsHidden '*|'dscl:. -create /Users/_nixbld2 RealName '*) ;;
  'dscl:. -create /Users/_nixbld2 PrimaryGroupID 350') echo update >> "$TEST_ROOT/events" ;;
  'dscl:. -delete /Users/nixbld2')
    echo delete >> "$TEST_ROOT/events"
    echo missing > "$TEST_ROOT/old"
    ;;
  'launchctl:managername')
    echo launchctl >> "$TEST_ROOT/events"
    echo Aqua
    ;;
  *)
    printf 'unexpected command: %s %s\n' "${0##*/}" "$*" >> "$TEST_ROOT/events"
    exit 97
    ;;
esac
STUB
chmod +x "$TEST_ROOT/bin/mock"
for mocked in id dscl sysadminctl launchctl tccutil createhomedir; do
  ln -s mock "$TEST_ROOT/bin/$mocked"
done

BASH_PATH="$(command -v bash)"
run_activation() {
  : > "$TEST_ROOT/events"
  : > "$TEST_ROOT/completed"
  status=0
  env -i PATH="$TEST_ROOT/bin" TEST_ROOT="$TEST_ROOT" DENIAL="${1:-none}" \
    "$BASH_PATH" --noprofile --norc "$TEST_ROOT/activate" > "$TEST_ROOT/output" 2>&1 || status=$?
}
expect_events() {
  actual="$(cat "$TEST_ROOT/events")"
  [ "$actual" = "$1" ] || fail "expected events [$1], got [$actual]"
}
expect_success() {
  if [ "$status" -ne 0 ] || [ ! -s "$TEST_ROOT/completed" ]; then
    cat "$TEST_ROOT/output" >&2
    fail "the user stages did not complete"
  fi
}

# No applicable operation, including an old account protected by its UID.
echo 999 > "$TEST_ROOT/new"
echo missing > "$TEST_ROOT/old"
run_activation
expect_success
expect_events ''

echo missing > "$TEST_ROOT/new"
run_activation
expect_success
expect_events "$(printf 'read\nwrite\ncreate\nupdate')"
[ "$(cat "$TEST_ROOT/new")" = 352 ] || fail "the user was not created"
run_activation
expect_success
expect_events update

echo 999 > "$TEST_ROOT/new"
echo 600 > "$TEST_ROOT/old"
run_activation
expect_success
expect_events "$(printf 'read\nwrite\ndelete')"
[ "$(cat "$TEST_ROOT/old")" = missing ] || fail "the old user was not deleted"
run_activation
expect_success
expect_events ''

# The launchctl stub models Aqua, even though a refusal must never query it.
for operation in create delete; do
  case "$operation" in
    create) new=missing old=missing user=_nixbld2 ;;
    delete) new=999 old=600 user=nixbld2 ;;
  esac
  for denial in read write; do
    echo "$new" > "$TEST_ROOT/new"
    echo "$old" > "$TEST_ROOT/old"
    run_activation "$denial"
    [ "$status" -eq 1 ] && [ ! -s "$TEST_ROOT/completed" ] || fail "$operation continued after $denial failed"
    grep -qF "cannot $operation user $user: could not $denial" "$TEST_ROOT/output" || fail "$operation/$denial was not diagnosed"
    case "$denial" in
      read) expect_events read ;;
      write) expect_events "$(printf 'read\nwrite')" ;;
    esac
    [ "$(cat "$TEST_ROOT/new")" = "$new" ] && [ "$(cat "$TEST_ROOT/old")" = "$old" ] || fail "users changed after refusal"
  done
done
echo '[ok] user checks preserve create/delete and stop on refusal without resetting TCC or retrying'
