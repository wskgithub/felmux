#!/usr/bin/env bash
# The launcher's profile and the application's user data are both isolated.
set -euo pipefail
seconds=${1:-28800}
[[ $seconds =~ ^[1-9][0-9]{0,4}$ && $seconds -le 86400 ]]
dest=${2:-"dist/plugin-soak-$(date +%Y%m%d-%H%M%S)"}
mkdir -p "$(dirname "$dest")"
mkdir "$dest"
dest=$(realpath "$dest")
profile=$(mktemp -d)
export HOME="$profile" XDG_CONFIG_HOME="$profile/config" XDG_CACHE_HOME="$profile/cache" XDG_DATA_HOME="$profile/data" TMUX_TMPDIR="$profile"
unset TMUX TMUX_PANE
date -Is > "$dest/started"
echo RUNNING > "$dest/status"
trap 'code=$?; if ((code)); then echo "FAILED $code" > "$dest/status"; fi' EXIT
timeout "$((seconds+120))" xvfb-run -a node_modules/.bin/electron "${TM_ENTRY:-out/main/index.js}" --no-sandbox "--e2e-plugin-load=$seconds" --e2e-quit > "$dest/console.log" 2>&1
node ci/check-soak.mjs "$dest" "$seconds"
date -Is > "$dest/finished"
echo PASSED > "$dest/status"
