import { mkdirSync, writeFileSync, readFileSync, lstatSync } from 'node:fs'
import { join, basename, resolve } from 'node:path'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { signingBytes } from '../src/main/pluginSignature'
import { bundleDirectory, parsePackage } from '../src/main/pluginPackages'

import { writeSdk, compile } from './plugin-sdk'

const [action, input, destination, output] = process.argv.slice(2)
function run() {
  if (!input || !['create', 'create-ts', 'build', 'check', 'pack', 'keygen', 'sign'].includes(action))
    throw Error(
      'npm run plugin -- create|create-ts <folder> | build <folder> [output] | check <folder|package> | pack <folder> [output] | keygen <key.pem> | sign <package> <key.pem> <signed.tmplugin>'
    )
  const path = resolve(input)
  if (action === 'keygen') {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    writeFileSync(path, privateKey.export({ format: 'pem', type: 'pkcs8' }), { mode: 0o600, flag: 'wx' })
    console.log(
      'Ed25519',
      createHash('sha256')
        .update(publicKey.export({ type: 'spki', format: 'der' }))
        .digest('hex')
    )
    return
  }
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
  if (action === 'sign') {
    if (!destination || !output || !st.isFile() || parsePackage(raw).signer)
      throw Error('Expected an unsigned package, a private key path and a new output path')
    const keyFile = lstatSync(destination)
    if (!keyFile.isFile() || keyFile.size > 16384 || keyFile.mode & 0o077)
      throw Error('Use a private key file with mode 600')
    const key = createPrivateKey(readFileSync(destination))
    if (key.asymmetricKeyType !== 'ed25519') throw Error('Expected an Ed25519 key')
    raw = JSON.stringify({
      format: 2,
      payload: raw,
      publicKey: createPublicKey(key).export({ format: 'der', type: 'spki' }).toString('base64'),
      signature: sign(null, signingBytes(raw), key).toString('base64')
    })
  }
  const pkg = parsePackage(raw)
  if (pkg.signer) console.log('Ed25519', pkg.signer)
  if (action === 'sign') writeFileSync(output, raw, { flag: 'wx' })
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
