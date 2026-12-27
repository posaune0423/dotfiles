# macOS's /etc/profile runs path_helper before Bash reads this file.
# Move the selected tool paths ahead of its defaults and keep the other entries.
path_prepend() {
  [ -d "$1" ] || return 0
  local dir rest ordered
  rest=${PATH:+$PATH:}
  ordered=$1
  while [ -n "$rest" ]; do
    dir=${rest%%:*}
    rest=${rest#*:}
    [ "$dir" = "$1" ] || ordered=$ordered:$dir
  done
  export PATH="$ordered"
}

export XDG_CONFIG_HOME="${XDG_CONFIG_HOME:-$HOME/.config}"
if [ -r "$HOME/.config/mise/path.sh" ]; then
  . "$HOME/.config/mise/path.sh"
fi
unset -f path_prepend
