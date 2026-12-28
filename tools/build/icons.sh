#!/usr/bin/env bash
# 从同一矢量源直接渲染各个尺寸，避免逐级缩放导致小图标模糊。
set -euo pipefail
cd "$(dirname "$0")/../.."
for size in 16 24 32 48 64 128 256 512; do
  gdk-pixbuf-thumbnailer -s "$size" build/mark.svg "build/icons/${size}x${size}.png"
done
cp build/icons/512x512.png build/icon.png
