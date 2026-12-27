#!/usr/bin/env bash
# xvfb-run -a bash ci/stress.sh [20 50 100]
set -euo pipefail
root=$(mktemp -d)
export HOME="$root" XDG_CONFIG_HOME="$root/config" XDG_CACHE_HOME="$root/cache"
export XDG_DATA_HOME="$root/share" TMUX_TMPDIR="$root"
unset TMUX TMUX_PANE
command -v xdotool >/dev/null
if [ "$#" = 0 ]; then set -- 20 50 100; fi
gpu=(--use-angle=swiftshader --enable-unsafe-swiftshader)
if [[ -n ${TM_GPU_VENDOR:-} ]]; then
  export TM_PERF=1
  gpu=(--use-gl=angle --use-angle=vulkan --use-vulkan=native --enable-features=Vulkan
       --disable-vulkan-surface --ignore-gpu-blocklist "--e2e-gpu-vendor=$TM_GPU_VENDOR")
fi
for n in "$@"; do
  [[ $n =~ ^[1-9][0-9]{0,2}$ && $n -ge 3 && $n -le 100 ]]
  log="$root/$n.log"
  node_modules/electron/dist/electron "${TM_ENTRY:-out/main/index.js}" --no-sandbox \
    --e2e-tabs="$((n - 1))" --e2e-settings --e2e-tab-menu --stress-output --soak-seconds="${TM_SOAK_SECONDS:-0}" --e2e-quit "${gpu[@]}" > "$log" 2>&1 &
  pid=$!
  for ((i=0; i<1800; i++)); do
    kill -0 "$pid" 2>/dev/null || break
    marker=$(awk '/^E2E_XDO_MARKER/{print $2}' "$log")
    if [[ -n "$marker" ]]; then
      wid=$(xdotool search --onlyvisible --pid "$pid" | head -1)
      xdotool windowfocus "$wid"
      xdotool mousemove --window "$wid" 650 450 click 1
      sleep .15
      xdotool type --delay 18 "echo $marker"
      xdotool key Return
      break
    fi
    sleep .1
  done
  wait "$pid" || { tail -14 "$log"; exit 1; }
  grep -E '^E2E_(RESULT|STRESS|SOAK|PERF|TAB_MENU|WEBGL_RENDERER)' "$log"
  if [[ ${TM_STRESS_PLUGINS:-0} == 1 ]]; then
    grep -Eq '^E2E_STRESS .*"plugins":\{"installed":50,"active":10\}' "$log" || {
      echo 'Missing plugin load during terminal stress test' >&2
      exit 1
    }
  fi
done
