#!/usr/bin/env bash
# 宿主目录也使用临时路径，确保即便隔离逻辑回归也只会碰到测试数据。
set -euo pipefail
root=$(mktemp -d)
export HOME="$root" XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache"
export XDG_DATA_HOME="$root/share" TMUX_TMPDIR="$root"
unset TMUX TMUX_PANE ZDOTDIR
# Ubuntu 的全局 zsh 补全会检查宿主机目录并交互提问。测试只使用隔离的 shell 集成。
export skip_global_compinit=1
tmux -L termmgr-99999999 new-session -d -s neighbor 'sleep 600'
trap 'tmux -L termmgr-99999999 kill-session -t neighbor || true' EXIT
run_suite() {
  timeout 120 node_modules/.bin/electron "${TM_ENTRY:-out/main/index.js}" --no-sandbox --e2e-quit "$@"
  tmux -L termmgr-99999999 has-session -t neighbor
}
for suite in startup profile-refresh themes brand language search input cli workflow resilience productivity efficiency recovery workbench protocol scroll ime drop splits zoom links sidebar palette files plugins code-plugins ecosystem plugin-load agents webgl-fallback; do
  if [[ $suite == ecosystem ]]; then
    openssl req -x509 -newkey rsa:2048 -nodes -days 1 -subj /CN=localhost -addext "subjectAltName=IP:127.0.0.1" -keyout "$root/https.key" -out "$root/https.crt" 2>/dev/null
    TM_TEST_HTTPS="$root" NODE_EXTRA_CA_CERTS="$root/https.crt" run_suite "--e2e-$suite"
  else
    run_suite "--e2e-$suite"
  fi
done
# Fractional scrollTop rounding can swallow the first wheel tick after a full-screen program.
run_suite --force-device-scale-factor=1.5 --e2e-scroll
# Check that the fitted grid and tmux still agree after a fractional-scale window resize.
run_suite --force-device-scale-factor=1.5 --e2e-splits
run_suite --e2e-startup --saved-graphemes
run_suite --use-angle=swiftshader --enable-unsafe-swiftshader --e2e-webgl
run_suite --e2e-park=ui --e2e-user-data="$root/park"
run_suite --e2e-session=phase1 --e2e-user-data="$root/session" | tee "$root/first.log"
marker=$(awk '/^E2E_SESS1_MARKER /{print $2}' "$root/first.log")
test -n "$marker"
run_suite --e2e-session=phase2 --e2e-user-data="$root/session" --e2e-sess-marker="$marker"

# 合法超长目录名写入后应可恢复。再模拟旧版本的超长标题和损坏的单个条目。
long="$root/$(printf '%0201d' 1)"
mkdir "$long"
run_suite --e2e-park=seed --e2e-user-data="$root/long" --open-dir="$long"
node - "$root/long/.tm-test/data/sessions.json" <<'JS'
const fs = require('node:fs')
const file = process.argv[2]
const session = require(file)
if (session.background[0].title.length !== 200) throw new Error('title limit')
session.background[0].title += 'x'
session.tabs.push(null)
session.groups.push({name: 'missing-id'})
fs.writeFileSync(file, JSON.stringify(session))
JS
run_suite --e2e-park=yes --e2e-user-data="$root/long"
run_suite --e2e-keep=seed --e2e-user-data="$root/keep"
run_suite --e2e-keep=open --e2e-user-data="$root/keep" --open-dir="$root/keep"
run_suite --e2e-keep=prune --e2e-user-data="$root/prune"
for phase in seed no again; do
  run_suite --e2e-park="$phase" --e2e-user-data="$root/no"
done
for phase in front stay; do
  run_suite --e2e-park="$phase" --e2e-user-data="$root/front"
done

# 同一个临时配置连续跨启动，一次性安全模式既不能失效也不能遗留。
for phase in seed safe normal broken; do
  if [[ $phase == broken ]]; then printf '{' > "$root/maintenance/.tm-test/data/settings.json"; fi
  run_suite --e2e-maintenance="$phase" --e2e-user-data="$root/maintenance"
done
