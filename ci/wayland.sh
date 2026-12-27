#!/usr/bin/env bash
# 在独立 Xvfb 中启动带键鼠座席的 Weston。Electron 只连接内层 Wayland。
set -euo pipefail
root=$(mktemp -d)
export HOME="$root" XDG_RUNTIME_DIR="$root" XDG_CONFIG_HOME="$root/config"
export XDG_CACHE_HOME="$root/cache" XDG_DATA_HOME="$root/share" TMUX_TMPDIR="$root"
unset TMUX TMUX_PANE WAYLAND_DISPLAY
case ${1:-links} in
  links) size=(--width=1200 --height=880); suite=--e2e-links ;;
  settings) size=(--width=720 --height=480); suite=--e2e-brand ;;
  *) echo "Usage: $0 [links|settings]" >&2; exit 2 ;;
esac
renderer=--use-pixman
if [[ $(weston --help) == *--renderer=* ]]; then renderer=--renderer=pixman; fi
weston --no-config --socket=term-test --backend=x11-backend.so --shell=kiosk-shell.so \
  "${size[@]}" "$renderer" --idle-time=0 > "$root/weston.log" 2>&1 &
pid=$!
cleanup() {
  kill "$pid" 2>/dev/null || true
  wait "$pid" || true
  rm -rf -- "$root"
}
trap cleanup EXIT
for i in {1..100}; do
  [[ -S "$root/term-test" ]] && break
  kill -0 "$pid" 2>/dev/null || break
  sleep .05
done
if [[ ! -S "$root/term-test" ]]; then cat "$root/weston.log"; exit 1; fi
wid=$(timeout 10 xdotool search --onlyvisible --sync --limit 1 --class 'Weston')
xdotool windowfocus "$wid"
unset DISPLAY
export WAYLAND_DISPLAY=term-test XDG_SESSION_TYPE=wayland
timeout 75 node_modules/.bin/electron "${TM_ENTRY:-out/main/index.js}" \
  --no-sandbox --ozone-platform=wayland "$suite" --e2e-quit
