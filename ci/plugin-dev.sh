#!/usr/bin/env bash
# Stage a copy, leaving both the source project and regular Term Manager profile untouched.
set -euo pipefail
project=${1:?Usage: npm run plugin:dev -- path-to-plugin}
root=$(mktemp -d)
npm run plugin -- stage "$project" "$root/preview"
npm run build
mkdir -p "$root/home"
export HOME="$root/home" TMUX_TMPDIR="$root" XDG_CONFIG_HOME="$root/config"
export XDG_DATA_HOME="$root/data" XDG_CACHE_HOME="$root/cache"
unset TMUX TMUX_PANE ZDOTDIR
echo "Open Settings → Plugins in this preview. Profile and logs remain in $root"
node_modules/.bin/electron out/main/index.js --user-data-dir="$root/preview" --open-dir="$HOME" 2>&1 | tee "$root/preview.log"
