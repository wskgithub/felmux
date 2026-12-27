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
node "$cli" keygen "$root/key.pem" > "$root/key-info"
test "$(stat -c %a "$root/key.pem")" = 600
if node "$cli" keygen "$root/key.pem" 2>/dev/null; then exit 1; fi
node "$cli" sign "$root/demo.tmplugin" "$root/key.pem" "$root/signed.tmplugin"
node "$cli" check "$root/signed.tmplugin" > "$root/checked"
grep -E '^Ed25519 [0-9a-f]{64}$' "$root/key-info" | grep -Fxf - "$root/checked"
sed 's/Hello, terminal!/unreviewed/' "$root/signed.tmplugin" > "$root/modified.tmplugin"
if node "$cli" check "$root/modified.tmplugin" > "$root/error" 2>&1; then exit 1; fi
grep -q 'signature' "$root/error"
if node "$cli" sign "$root/signed.tmplugin" "$root/key.pem" "$root/again.tmplugin" 2>/dev/null; then exit 1; fi
test ! -e "$root/again.tmplugin"
node --test ci/official.mjs
for id in diff-viewer project-tasks;do
  node "$cli" pack "examples/$id" "$root/$id.tmplugin"
  cmp "examples/$id.tmplugin" "$root/$id.tmplugin"
done
for dir in plugins-builtin/*; do node "$cli" check "$dir"; done
node "$cli" pack examples/test-explorer "$root/test-explorer.tmplugin"
cmp examples/test-explorer.tmplugin "$root/test-explorer.tmplugin"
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
node "$cli" stage "$root/demo-ts" "$root/ts-preview"
cmp "$root/demo-ts.tmplugin" "$root/ts-preview/plugin-packages/demo-ts.tmplugin"
printf '\ntermManager.init(42)\n' >> "$root/demo-ts/main.ts"
if node "$cli" build "$root/demo-ts" "$root/invalid.tmplugin" > "$root/error" 2>&1; then exit 1; fi
grep -q 'TS2345' "$root/error"
test ! -e "$root/invalid.tmplugin"
node "$cli" stage "$root/demo.tmplugin" "$root/preview"
cmp "$root/demo.tmplugin" "$root/preview/plugin-packages/demo.tmplugin"
if node "$cli" stage "$root/demo.tmplugin" "$root/preview" 2>/dev/null; then exit 1; fi
node "$cli" inspect "$root/signed.tmplugin" > "$root/inspect.json"
node -e 'if(!require(process.argv[1]).signer)process.exit(1)' "$root/inspect.json"
node "$cli" submit "$root/signed.tmplugin" "$root/submission" MIT
if node "$cli" submit "$root/demo.tmplugin" "$root/unsigned" MIT 2>/dev/null; then exit 1;fi
test ! -e "$root/unsigned"
node "$cli" index "$root/submission" "$root/submission/index.json"
node -e 'if(require(process.argv[1])[0].id!=="demo")process.exit(1)' "$root/submission/index.json"
printf ' ' >> "$root/submission/demo.tmplugin"
if node "$cli" index "$root/submission" "$root/stale.json" 2>/dev/null; then exit 1;fi
test ! -e "$root/stale.json"
echo PLUGIN_TOOLS_OK
