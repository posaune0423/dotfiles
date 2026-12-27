#!/bin/sh
# Test the git hooks in a throwaway repository: a commit with a format error or a
# secret stops, unstaged changes stay, worktrees and foreign hooks work.
set -eu

REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
for tool in lefthook gitleaks just shfmt shellcheck jq; do
  if ! command -v "$tool" > /dev/null; then
    echo "$tool not found" >&2
    exit 1
  fi
done

WORK_DIR="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-hooks.XXXXXX")"
trap 'rm -rf "$WORK_DIR"' EXIT HUP INT TERM
# A hook that runs this test hands its own repository down through variables.
# shellcheck disable=SC2046 # a list of names
unset $(git rev-parse --local-env-vars)
# No settings of the account, and no network.
export HOME="$WORK_DIR/home" GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1
export https_proxy=http://127.0.0.1:9 http_proxy=http://127.0.0.1:9
export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com
export GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com
mkdir "$HOME"

fail() {
  echo "[fail] $1" >&2
  cat "$WORK_DIR/log" >&2
  exit 1
}
must_pass() {
  what="$1"
  shift
  "$@" > "$WORK_DIR/log" 2>&1 || fail "$what"
}
must_stop() {
  what="$1"
  text="$2"
  shift 2
  if "$@" > "$WORK_DIR/log" 2>&1; then fail "$what"; fi
  grep -qF -- "$text" "$WORK_DIR/log" || fail "$what: the message lacks '$text'"
}

repo="$WORK_DIR/repo"
git init --quiet --bare "$WORK_DIR/remote.git"
git init --quiet -b main "$repo"
cd "$repo"
git remote add origin "$WORK_DIR/remote.git"
(cd "$REPO_ROOT" && tar -cf - lefthook.yml justfile stylua.toml .bash_profile .config/mise/path.sh .zshenv .zprofile .zshrc \
  scripts/restore-dotfile-links.sh nix/modules/home/check-links.sh \
  scripts/format.sh scripts/format scripts/check-staged.sh scripts/check-push.sh scripts/run-checks.sh) | tar -xf -
# One small check instead of the real list, which contains this test.
# shellcheck disable=SC2016 # expanded later
echo 'test ! -e broken && test -z "${GIT_DIR:-}"' > scripts/checks.txt
git add .
git commit --quiet -m start
sh "$REPO_ROOT/scripts/install-git-hooks.sh" "$repo"

printf 'a=1\n' > good.sh
git add good.sh
must_pass "a clean commit" git commit -m good

printf 'if true; then\n      a=1\nfi\n' > bad.sh
git add bad.sh
must_stop "a format error" "would reformat: bad.sh" git commit -m bad
must_stop "a format error" "Run \`just format\`" git commit -m bad

# The staged version counts, and the rest of the file stays as it is.
printf 'a=2\n' > bad.sh
git add bad.sh
printf 'if true; then\n      a=3\nfi\n' > bad.sh
printf 'x' > untracked
must_pass "a partly staged file" git commit -m partly
[ "$(git show HEAD:bad.sh)" = "a=2" ] || fail "the commit has other content than the staged one"
[ "$(sed -n 2p bad.sh)" = "      a=3" ] || fail "the unstaged change is gone"
[ "$(git status --porcelain)" = " M bad.sh
?? untracked" ] || fail "the hook changed what is staged"

# `git commit <file>` uses an index of its own.
must_stop "a commit of one named file" "would reformat: bad.sh" git commit -m named bad.sh
git checkout --quiet -- bad.sh
rm untracked

# Put together here, so this file holds no secret itself.
printf 'token = "%s_%s"\n' ghp 'Zq8Lr2Vx7Tn4Kd9Wb3Hs6Jf1Mc5Pg0YaEuRi' > secret.txt
git add secret.txt
must_stop "a secret" "look like they hold a secret" git commit -m secret
if grep -q Zq8Lr2Vx7 "$WORK_DIR/log"; then fail "the message shows the secret"; fi
git rm --quiet --cached secret.txt
rm secret.txt

git mv good.sh 'name with spaces.sh'
git rm --quiet bad.sh
must_pass "a renamed and a deleted file" git commit -m moved

must_pass "a push" git push origin main
touch broken
must_stop "a failed check before a push" "A check failed" git push origin main:other
must_pass "deleting a remote branch" git push origin :main
rm broken

git worktree add --quiet -b topic "$WORK_DIR/worktree"
cd "$WORK_DIR/worktree"
printf 'if true; then\n      a=1\nfi\n' > bad.sh
git add bad.sh
must_stop "a format error in a worktree" "would reformat: bad.sh" git commit -m bad
git rm --quiet --force bad.sh
must_pass "a push from a worktree" git push origin topic
git rm --quiet lefthook.yml
must_pass "a branch without lefthook.yml" git commit -m old
cd "$repo"

hook="$(git rev-parse --git-dir)/hooks/pre-commit"
echo '# mine' > "$hook"
sh "$REPO_ROOT/scripts/install-git-hooks.sh" "$repo" > "$WORK_DIR/log" 2>&1
[ "$(cat "$hook")" = "# mine" ] || fail "a hook from somebody else was replaced"
grep -q 'left .*pre-commit alone' "$WORK_DIR/log" || fail "no message about the foreign hook"

echo "[ok] the hooks stop bad commits and pushes, and change no file"
