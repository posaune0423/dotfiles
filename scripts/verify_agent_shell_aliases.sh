#!/bin/sh
set -eu

REPO_ROOT="$(CDPATH='' cd -- "$(dirname -- "$0")/.." && pwd)"
TEST_HOME="$(mktemp -d "${TMPDIR:-/tmp}/dotfiles-agent-aliases.XXXXXX")"
trap 'rm -rf "$TEST_HOME"' EXIT HUP INT TERM

ZSH="$(command -v zsh)"
FISH="$(command -v fish)"
mkdir -p "$TEST_HOME/bin" "$TEST_HOME/.config/zsh" "$TEST_HOME/.config/fish/conf.d"
ln -s "$REPO_ROOT/.zshrc" "$TEST_HOME/.zshrc"
ln -s "$REPO_ROOT/.config/zsh/aliases.zsh" "$TEST_HOME/.config/zsh/aliases.zsh"
ln -s "$REPO_ROOT/.config/fish/conf.d/98_aliases.fish" "$TEST_HOME/.config/fish/conf.d/98_aliases.fish"
printf '%s\n' '#!/bin/sh' 'printf "eza %s\n" "$*"' > "$TEST_HOME/bin/eza"
chmod +x "$TEST_HOME/bin/eza"

zsh_agent_check='
  for tool in ls rm cp mv; do
    if [[ $(type -w "$tool") != "$tool: command" ]]; then
      type "$tool" >&2
      exit 1
    fi
  done
  ls "$HOME" > /dev/null
'
fish_agent_check='
  for tool in rm cp mv
    if test (type -t $tool) != file
      type $tool >&2
      exit 1
    end
  end
  set -l listed (ls "$HOME"); or exit 1
  test "$listed" = (command ls "$HOME")
'

failed=0
check() {
  label="$1"
  shift
  if env -i HOME="$TEST_HOME" ZDOTDIR="$TEST_HOME" XDG_CONFIG_HOME="$TEST_HOME/.config" \
    PATH="$TEST_HOME/bin:/usr/bin:/bin" LC_ALL=C TERM=dumb "$@"; then
    printf '[ok] %s\n' "$label"
  else
    printf '[fail] %s\n' "$label" >&2
    failed=1
  fi
}

check 'zsh under Claude Code uses external file commands' CLAUDECODE=1 "$ZSH" -ic "$zsh_agent_check"
check 'fish under Claude Code uses system file commands' CLAUDECODE=1 "$FISH" -ic "$fish_agent_check"
check 'zsh under Codex uses external file commands' CODEX_THREAD_ID=test-thread "$ZSH" -ic "$zsh_agent_check"
check 'fish under Codex uses system file commands' CODEX_THREAD_ID=test-thread "$FISH" -ic "$fish_agent_check"
check 'non-interactive fish uses system file commands' "$FISH" -c "$fish_agent_check"
check 'interactive zsh keeps the eza alias' "$ZSH" -ic 'test "$(ls)" = "eza -g --icons"'
check 'interactive fish keeps the eza alias' "$FISH" -ic 'test (ls) = "eza -g --icons"'
exit "$failed"
