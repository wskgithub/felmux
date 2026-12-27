#!/usr/bin/env bash
# 逐个解包并启动实际分发物，避免只验证 linux-unpacked 而漏掉打包时的差异。
set -euo pipefail
dir=$(realpath "${1:-dist}")
version=$(node -p 'require("./package.json").version')
deb="felmux_${version}_amd64.deb"
rpm="felmux-$version.x86_64.rpm"
image="Felmux-$version.AppImage"
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
mkdir -p "$root"/{deb,rpm,image}

# Extract only one application tree at a time on space-constrained builders.
for format in deb rpm image; do
  case "$format" in
    deb) dpkg-deb -x "$dir/$deb" "$root/deb" ;;
    rpm) rpm2cpio "$dir/$rpm" | (cd "$root/rpm" && cpio -idm --no-absolute-filenames) ;;
    image) (cd "$root/image" && "$dir/$image" --appimage-extract > /dev/null) ;;
  esac
  echo "Checking $format"
  if [[ "$format" == image ]]; then
    app="$root/image/squashfs-root"
    prefix="$app"
    desktop="$app/term-manager.desktop"
    cmp build/icon.png "$app/term-manager.png"
  else
    prefix="$root/$format"
    app="$prefix/opt/term-manager"
    desktop="$prefix/usr/share/applications/term-manager.desktop"
    test -x "$prefix/usr/bin/felmux"
    cmp build/felmux "$prefix/usr/bin/felmux"
    ext="$root/$format/usr/share/nautilus-python/extensions"
    cmp "$ext/term_manager_nautilus.py" build/nautilus-python/term_manager_nautilus.py
    cmp "$ext/term-manager-agents.json" src/shared/agents.json
  fi
  grep -qx 'Name=Felmux' "$desktop"
  grep -qx 'StartupWMClass=term-manager' "$desktop"
  test -x "$app/term-manager"
  for size in 16 24 32 48 64 128 256 512; do
    dims="${size}x${size}"
    cmp "build/icons/$dims.png" "$prefix/usr/share/icons/hicolor/$dims/apps/term-manager.png"
  done
  echo "Launcher icons verified for $format"
  diff -r plugins-builtin "$app/resources/plugins"
  echo "All built-in plugins verified for $format"
  echo "Files translations verified for $format"
  cmp "$app/resources/app.asar" "$dir/linux-unpacked/resources/app.asar"
  cmp native/target/release/term_transport.node "$app/resources/term_transport.node"
  TERM_MANAGER_CORE=rust timeout 90 xvfb-run -a bash ci/check-release.sh "$app"
  rm -rf -- "$root/$format"
done

(cd "$dir" && sha256sum "$deb" "$rpm" "$image" > SHA256SUMS && sha256sum --check --strict SHA256SUMS)
node ci/check-docs.mjs --checksums "$dir/SHA256SUMS"
