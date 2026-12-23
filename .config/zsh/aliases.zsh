#---------------------------
# Aliases
#---------------------------

# File operations
if [[ "${CLAUDECODE:-}" != 1 && -z "${CODEX_THREAD_ID:-}" ]]; then
  alias ls='eza -g --icons=auto'
  alias ll='eza -g -l --icons=auto'
  alias rm='rm -i'
  alias cp='cp -i'
  alias mv='mv -i'
fi

# Editor
alias vi='nvim'
alias vim='nvim'

# Terminal utilities
alias less='less -NM'
alias reload='source ~/.zshrc'
alias restart='exec $SHELL -l'
alias sleepon='sudo pmset -a disablesleep 0'
alias sleepoff='sudo pmset -a disablesleep 1'

# Development tools
alias g='git'
alias pn='pnpm'
alias pip=pip3

# GitHub: open PR page if exists, otherwise repo page
gho() {
  gh pr view --web 2> /dev/null || gh browse
}

# Cursor内でのみqコマンドを無効化
if [[ "$TERM_PROGRAM" == "vscode" ]] || [[ -n "$CURSOR_TRACE_ID" ]]; then
  alias q='echo "q command disabled in Cursor terminal"'
fi
