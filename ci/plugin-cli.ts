import { mkdirSync, writeFileSync, readFileSync, lstatSync } from 'node:fs'
import { join, basename, resolve } from 'node:path'
import { bundleDirectory, parsePackage } from '../src/main/pluginPackages'

import { writeSdk, compile } from './plugin-sdk'

const [action, input, destination] = process.argv.slice(2)
function run() {
  if (!input || !['create', 'create-ts', 'build', 'check', 'pack'].includes(action))
    throw Error(
      'npm run plugin -- create|create-ts <folder> | build <folder> [output] | check <folder|package> | pack <folder> [output]'
    )
  const path = resolve(input)
  if (action === 'create' || action === 'create-ts') {
    const typed = action === 'create-ts'
    const id = basename(path)
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw Error('Use a lowercase folder name, e.g. my-panel')
    mkdirSync(path)
    const manifest = {
      apiVersion: 2,
      id,
      name: id,
      version: '1.0.0',
      entry: 'main.js',
      panel: { title: id.slice(0, 40) }
    }
    writeFileSync(join(path, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
    writeFileSync(
      join(path, typed ? 'main.ts' : 'main.js'),
      [
        "const tm = termManager.init('" + id + "')",
        'tm.panel.useTheme()',
        'const render = ' +
          (typed ? "(lang: 'en'|'zh-CN')" : 'lang') +
          " => { document.body.textContent = lang === 'en' ? 'Hello, terminal!' : '你好，终端！' }",
        'tm.ui.language().then(render)',
        "tm.on('language-changed', ({language}) => render(language))",
        "document.addEventListener('keydown', e => { if(e.key === 'Escape') tm.panel.close() })",
        ''
      ].join('\n')
    )
    if (typed) {
      writeSdk(path)
      console.log('Created TypeScript project', id)
      return
    }
  }
  const st = lstatSync(path)
  if (st.isSymbolicLink()) throw Error('Select the original file or folder, not a symbolic link')
  if (!st.isDirectory() && (!st.isFile() || st.size > 2_097_152))
    throw Error('Package must be a file up to 2 MiB')
  let raw = st.isDirectory() ? bundleDirectory(path) : readFileSync(path, 'utf8')
  if (action === 'build') {
    if (!st.isDirectory()) throw Error('Expected project folder')
    const bundle = JSON.parse(raw)
    const entry = JSON.parse(bundle.files['manifest.json']).entry
    if (entry !== 'main.js' || entry in bundle.files) throw Error('Reserve main.js for the TypeScript output')
    bundle.files[entry] = compile(path)
    raw = JSON.stringify(bundle)
  }
  const pkg = parsePackage(raw)
  console.log('OK', pkg.id, pkg.version, pkg.activation, pkg.digest)
  if (action === 'pack' || action === 'build') {
    const target = destination || pkg.id + '.tmplugin'
    writeFileSync(target, raw, { flag: 'wx' })
    console.log(target)
  }
}
try {
  run()
} catch (err) {
  console.error('Plugin:', String(err))
  process.exitCode = 1
}
