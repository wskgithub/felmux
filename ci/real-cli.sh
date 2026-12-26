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
"$app" "${TM_ENTRY:-out/main/index.js}" --user-data-dir="$config" --no-sandbox --open-dir="$root" >"$root/app.log" 2>&1 &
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
# 同一个 PTY 拆出前后只协商一次，比较查询结果和真实 Ctrl+J 字节。
xdotool key ctrl+shift+d
sleep .5
split=$(tmux -L "$sock" list-panes -F '#{pane_id} #{pane_active}' | awk '$2==1 {print $1}')
test "$split" != "$pane"
ttyfile=$(tmux -L "$sock" display-message -p -t "$split" '#{pane_tty}')
tmux -L "$sock" send-keys -t "$split" -l 'stty raw -echo; printf "\033[>1u\033[?u"; exec stdbuf -o0 od -An -tx1 -w1 -v > bytes'
tmux -L "$sock" send-keys -t "$split" Enter
sleep .5
xdotool key ctrl+j
sleep .3
xdotool key ctrl+alt+shift+d
sleep .7
[[ $(tmux -L "$sock" display-message -p -t "$split" '#{pane_tty}') == "$ttyfile" ]]
[[ $(tmux -L "$sock" list-windows | wc -l) -eq 2 ]]
printf '\033[?u' > "$ttyfile"
sleep .3
xdotool key ctrl+j
sleep .4
node - "$root/bytes" <<'JS'
const hex = require('fs').readFileSync(process.argv[2], 'utf8').replace(/\s/g, '')
if (Buffer.from(hex, 'hex').toString() !== '\x1b[?1u\x1b[106;5u'.repeat(2)) throw Error(hex)
JS
echo 'PANE_KEYS_OK'
tmux -L "$sock" kill-pane -t "$split"
sleep .3
xdotool key ctrl+shift+q
wait "$pid"
