#!/usr/bin/env bash
# 在独立 Xvfb 下运行。用真正的 X11 键盘驱动终端和 TUI。
set -euo pipefail
root=$(mktemp -d)
export HOME="$root" XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache" XDG_DATA_HOME="$root/share"
export TMUX_TMPDIR="$root" SHELL=/bin/bash
unset TMUX TMUX_PANE
config="$XDG_CONFIG_HOME/term-manager"
mkdir -p "$config"
echo '{"version":1,"disabled":["files"]}' > "$config/plugin-state.json"
echo '{"version":1,"commandHistory":true}' > "$config/settings.json"
app=node_modules/electron/dist/electron
"$app" out/main/index.js --user-data-dir="$config" --no-sandbox --open-dir="$root" >"$root/app.log" 2>&1 &
pid=$!
wid=$(timeout 12 xdotool search --onlyvisible --sync --pid "$pid" | head -1)
xdotool windowfocus --sync "$wid"
for i in {1..80}; do [[ -s "$config/sessions.json" ]] && break; sleep .1; done
sock=$(node -p 'require(process.argv[1]).socketName' "$config/sessions.json")
trap 'tmux -L nested kill-server 2>/dev/null || true; tmux -L "$sock" kill-server 2>/dev/null || true' EXIT
pane=$(tmux -L "$sock" list-panes -F '#{pane_id}' |head -1)
wait_mode() {
  for i in {1..80};do
    if [[ $(tmux -L "$sock" display-message -p -t "$pane" '#{alternate_on}') = "$1" ]]; then return; fi
    sleep .08
  done
  tmux -L "$sock" capture-pane -pt "$pane" | tail -15
  exit 1
}
send_line() { xdotool type --delay 6 -- "$1"; xdotool key Return; sleep .4; }
sleep .6
if command -v vim >/dev/null; then
  send_line 'vim -Nu NONE -n sample'
  wait_mode 1
  xdotool type 'iINPUT_THROUGH_VIM'
  xdotool key Escape
  send_line ':wq'
  wait_mode 0
  grep -qx INPUT_THROUGH_VIM "$root/sample"
  echo 'VIM_OK'
fi
if command -v htop >/dev/null; then
  send_line htop
  wait_mode 1
  xdotool key Down Up q
  wait_mode 0
  echo 'HTOP_OK'
fi
send_line 'TMUX= tmux -L nested -f /dev/null new-session'
wait_mode 1
send_line 'echo inside > nested-result'
grep -qx inside "$root/nested-result"
send_line exit
wait_mode 0
send_line 'echo back > outer-result'
grep -qx back "$root/outer-result"
echo 'NESTED_TMUX_OK'
xdotool key ctrl+shift+q
wait "$pid"
