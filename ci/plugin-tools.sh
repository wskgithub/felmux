#!/usr/bin/env bash
# Exercise the same entry point a first-time author uses, without running plugin code.
set -euo pipefail
root=$(mktemp -d)
trap 'rm -rf -- "$root"' EXIT
npm run plugin -- create "$root/demo"
cli=node_modules/.tmp/plugin.cjs
long_id=$(printf 'a%.0s' {1..64})
node "$cli" create "$root/$long_id"
node "$cli" check "$root/$long_id" | grep -q "OK $long_id "
ln -s "$root/demo" "$root/link"
if node "$cli" pack "$root/link" "$root/link.tmplugin" > "$root/linked" 2>&1; then
  echo 'Unexpected success for a symlinked folder' >&2
  exit 1
fi
grep -q 'symbolic link' "$root/linked"
test ! -e "$root/link.tmplugin"
node "$cli" pack "$root/demo" "$root/demo.tmplugin"
node "$cli" check "$root/demo.tmplugin"
for dir in plugins-builtin/*; do node "$cli" check "$dir"; done
node "$cli" pack examples/focus-timer "$root/focus-timer.tmplugin"
cmp examples/focus-timer.tmplugin "$root/focus-timer.tmplugin"
node "$cli" pack examples/text-stats "$root/text-stats.tmplugin"
cmp examples/text-stats.tmplugin "$root/text-stats.tmplugin"
node - <<'JS'
const fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict')
for(const p of require('./examples/catalog.json')){
 const bytes=fs.readFileSync('examples/'+p.id+'.tmplugin')
 assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'),p.sha256)
}
JS
printf '%s\n' 'const const =' > "$root/demo/main.js"
if node "$cli" check "$root/demo" > "$root/bad" 2>&1; then
  echo 'Unexpected success for a syntax error' >&2
  exit 1
fi
grep -q 'SyntaxError' "$root/bad"
node "$cli" create-ts "$root/demo-ts"
node "$cli" build "$root/demo-ts" "$root/demo-ts.tmplugin"
node "$cli" check "$root/demo-ts.tmplugin"
printf '\ntermManager.init(42)\n' >> "$root/demo-ts/main.ts"
if node "$cli" build "$root/demo-ts" "$root/invalid.tmplugin" > "$root/error" 2>&1; then exit 1; fi
grep -q 'TS2345' "$root/error"
test ! -e "$root/invalid.tmplugin"
echo PLUGIN_TOOLS_OK
