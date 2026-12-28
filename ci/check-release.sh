#!/usr/bin/env bash
# 在独立的 Xvfb 上运行。验证真实分发物的会话保存、单实例投递和测试代码剔除。
set -euo pipefail
trap 'echo "Release check failed at line $LINENO" >&2' ERR
package=${1:-dist/linux-unpacked}
node - "$package/resources" <<'JS'
const fs = require('node:fs')
const path = require('node:path')
const asar = require('@electron/asar')
const root = process.argv[2]
const archive = path.join(root, 'app.asar')
const metadata = JSON.parse(asar.extractFile(archive, 'package.json').toString())
const expected = JSON.parse(fs.readFileSync('package.json', 'utf8'))
if (metadata.version !== expected.version) throw Error('Package version mismatch')
const icon = asar.listPackage(archive).find((file) => /^\/out\/main\/chunks\/icon-[^/]+\.png$/.test(file))
if (!icon || !asar.extractFile(archive, icon.slice(1)).equals(fs.readFileSync('build/icon.png'))) {
  throw Error('Window icon mismatch')
}
// 托管构建必须来自工作流对应的干净提交。本地有未提交修改时仍允许试打包。
const commit = process.env.TM_EXPECT_COMMIT || process.env.GITHUB_SHA
if (commit) {
  const main = asar.extractFile(archive, metadata.main.replace(/^\.\//, '')).toString()
  const revision = main.match(/\brevision:\s*["']([^"']+)["']/)?.[1]
  if (!revision || !/^[0-9a-f]{7,40}$/.test(revision) || !commit.startsWith(revision)) {
    throw Error('Unexpected package revision ' + revision + ', expected ' + commit)
  }
}
function check(file, text) {
  const match = text.match(/--e2e-|--smoke\b|__e2e\w+|SMOKE_OK|E2E_FAIL/i)
  if (match) throw new Error(`${file} contains ${match[0]}`)
}
for (const name of asar.listPackage(archive)) {
  if (!name.endsWith('.js')) continue
  check(name, asar.extractFile(archive, name.slice(1)).toString())
}
const files = path.join(root, 'plugins/files')
for (const name of ['main.js', 'preview.js', 'document.js', 'en.js']) {
  const file = path.join(files, name)
  check(file, fs.readFileSync(file, 'utf8'))
}
JS

root=$(mktemp -d)
export HOME="$root" XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache"
export XDG_DATA_HOME="$root/share" TMUX_TMPDIR="$root" SHELL=/bin/bash
unset TMUX TMUX_PANE
data="$XDG_CONFIG_HOME/term-manager"
mkdir -p "$data" "$root/second"
printf '%s\n' '{"version":1,"disabled":["files"]}' > "$data/plugin-state.json"
# 可选第二个目录用于升级回归，先用旧版创建会话，恢复时启动本次候选包。
seed_package=${2:-$package}
app="$seed_package/term-manager"
# 仅阻断测试应用的 attach。保留真正的 tmux 服务器和 shell，验证存档能跨进程恢复。
export TM_TEST_TMUX="$(command -v tmux)"
mkdir "$root/bin"
cat > "$root/bin/tmux" <<'SH'
#!/bin/bash
if [[ -f "$TMUX_TMPDIR/offline" && " $* " == *" attach-session "* ]]; then
  echo blocked >> "$TMUX_TMPDIR/attempts"
  exit 1
fi
exec "$TM_TEST_TMUX" "$@"
SH
chmod +x "$root/bin/tmux"
export PATH="$root/bin:$PATH"
"$app" --no-sandbox --e2e-input --smoke --open-dir="$root" &
pid=$!
wait_for_tabs() {
  for i in {1..150}; do
    kill -0 "$pid"
    if [[ -f "$data/sessions.json" ]] &&
       node -e 'const s=require(process.argv[1]); process.exit(Number(!(s.ownerPid===+process.argv[2] && s.tabs.length===+process.argv[3])))' \
       "$data/sessions.json" "$pid" "$1"; then return 0; fi
    sleep 0.1
  done
  echo "Unexpected session for $1 tabs" >&2
  return 1
}
# sessions.json 可能早于窗口映射到 X11，特别是首次启动时。
wait_for_window() {
  timeout 15 xdotool search --sync --onlyvisible --limit 1 --pid "$pid" || {
    echo "No visible application window for pid $pid" >&2
    return 1
  }
}
wait_for_tabs 1
# Alt+F 可被原生菜单截走。CDP 键盘输入绕过这层，用 X11 验证后续按键仍可编辑并提交。
window=$(wait_for_window)
xdotool windowfocus --sync "$window"
xdotool type --delay 12 'echo readline'
xdotool key alt+b alt+f
xdotool type --delay 12 ' > "$HOME/alt-result"'
xdotool key Return
for i in {1..50}; do
  [[ -s "$root/alt-result" ]] && break
  sleep 0.1
done
grep -qx readline "$root/alt-result"
timeout 15 "$app" --no-sandbox --e2e-tabs=20 --open-dir="$root/second"
wait_for_tabs 2
window=$(wait_for_window)
record="$data/sessions.json"
socket=$(node -p 'require(process.argv[1]).socketName' "$record")
session=$(node -p 'require(process.argv[1]).sessionName' "$record")
test -S "$root/tmux-$(id -u)/$socket"
trap 'tmux -L "$socket" kill-server 2>/dev/null || true' EXIT
tmux -L "$socket" send-keys -t "=$session:" 'sleep 90' Enter
sleep 0.4
before=$(tmux -L "$socket" list-panes -s -F '#{pane_pid} #{pane_current_command}')
grep -q sleep <<<"$before"
wait_for_failure() {
  for i in {1..80}; do
    if [[ -s "$root/attempts" ]] && [[ $(wc -l < "$root/attempts") -ge "$1" ]]; then return 0; fi
    sleep 0.1
  done
  return 1
}
touch "$root/offline"
tmux -L "$socket" detach-client -s "$session"
wait_for_failure 3
xdotool windowfocus --sync "$window" key ctrl+shift+t
sleep 0.5
wait_for_tabs 2
xdotool key ctrl+shift+q
wait "$pid"
test "$(node -p 'require(process.argv[1]).socketName' "$record")" = "$socket"
"$package/term-manager" --no-sandbox &
pid=$!
wait_for_failure 4
mv "$root/offline" "$root/online"
wait_for_tabs 2
test "$(node -p 'require(process.argv[1]).socketName' "$record")" = "$socket"
test "$(tmux -L "$socket" list-panes -s -F '#{pane_pid} #{pane_current_command}')" = "$before"
tmux -L "$socket" send-keys -t "=$session:" C-c
sleep 0.4
window=$(wait_for_window)
xdotool windowfocus --sync "$window" key ctrl+shift+q
wait "$pid"
node -e 'if (require(process.argv[1]).tabs.length) process.exit(1)' "$data/sessions.json"
echo 'Release checks passed'
