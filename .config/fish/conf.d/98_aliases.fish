#---------------------------
# Aliases
#---------------------------
# All shell aliases consolidated here
#---------------------------

#---------------------------
# File Operations
#---------------------------
if status is-interactive; and test "$CLAUDECODE" != 1; and test -z "$CODEX_THREAD_ID"
    alias ls 'eza -g --icons=auto'
    alias ll 'eza -g -l --icons=auto'
    alias lla 'eza -g -la --icons=auto'
    alias rm 'rm -i'
    alias cp 'cp -i'
    alias mv 'mv -i'
end

#---------------------------
# Editor
#---------------------------
alias vi nvim
alias vim nvim

#---------------------------
# Terminal Utilities
#---------------------------
alias less 'less -NM'
alias reload 'source ~/.config/fish/config.fish'
alias restart 'exec fish -l'
alias sleepon 'sudo pmset -a disablesleep 0'
alias sleepoff 'sudo pmset -a disablesleep 1'

#---------------------------
# Development Tools
#---------------------------
alias g git
alias pn pnpm
alias pip pip3

function gho
    gh pr view --web 2>/dev/null; or gh browse
end

#---------------------------
# Cursor Terminal: Disable q command
#---------------------------
if test "$TERM_PROGRAM" = vscode; or set -q CURSOR_TRACE_ID
    alias q 'echo "q command disabled in Cursor terminal"'
end
