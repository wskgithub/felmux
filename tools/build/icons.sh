#!/usr/bin/env bash
# 按目标尺寸选择矢量稿，保留小图标的留白和像素对齐。
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p build/icons
for size in 16 24 32 48 64 128 256 512; do
  case "$size" in
    16)    mark=build/mark-16.svg ;;
    24|32) mark=build/mark-small.svg ;;
    *)     mark=build/mark.svg ;;
  esac
  gdk-pixbuf-thumbnailer -s "$size" "$mark" "build/icons/${size}x${size}.png"
done
cp build/icons/512x512.png build/icon.png
