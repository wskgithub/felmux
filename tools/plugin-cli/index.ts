import { readdirSync, existsSync, mkdirSync, writeFileSync, readFileSync, lstatSync } from 'node:fs'
import { join, basename, resolve } from 'node:path'
import { createHash, createPrivateKey, createPublicKey, generateKeyPairSync, sign } from 'node:crypto'
import { listing, parseIndex } from '../../src/main/plugins/pluginMarket'
import { signingBytes } from '../../src/main/plugins/pluginSignature'
import { PluginPackages, bundleDirectory, parsePackage, summary } from '../../src/main/plugins/pluginPackages'

import { writeSdk, compile } from '../plugin-sdk/index'

const [action, input, destination, output] = process.argv.slice(2)
function run() {
  if (
    !input ||
    ![
      'create',
      'create-ts',
      'build',
      'check',
      'pack',
      'keygen',
      'sign',
      'stage',
      'inspect',
      'submit',
      'index'
    ].includes(action)
  )
    throw Error(
      'npm run plugin -- create|create-ts <folder> | build <folder> [output] | check <folder|package> | pack <folder> [output] | keygen <key.pem> | sign <package> <key.pem> <signed.tmplugin> | stage <folder|package> <new-profile> | inspect <package> | submit <signed.tmplugin> <new-folder> <license> | index <reviewed-folder> <new-index.json>'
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
        'const ui = tm.panel.useKit(render)',
        'function render() {',
        "  const heading = ui.el('h2', '', ui.t('你好，终端！', 'Hello, terminal!'))",
        "  const button = ui.el('button', 'primary', ui.t('复制', 'Copy'))",
        "  button.onclick = () => ui.copy(heading.textContent || '')",
        "  const header = ui.el('header')",
        '  header.append(heading, button)',
        '  document.body.replaceChildren(header)',
        '}',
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
  if (action === 'index') {
    if (!st.isDirectory() || !destination) throw Error('Choose a reviewed folder and a new index file')
    const files = readdirSync(path)
      .filter((f) => f.endsWith('.tmplugin'))
      .sort()
    if (!files.length || files.length > 200) throw Error('Expected 1 to 200 packages')
    const entries = files.map((file) => {
      const pkg = join(path, file)
      const release = pkg + '.json'
      for (const name of [pkg, release]) {
        const info = lstatSync(name)
        if (!info.isFile() || info.size > (name === pkg ? 2097152 : 8192)) throw Error('Invalid release file')
      }
      const meta = JSON.parse(readFileSync(release, 'utf8'))
      const actual = listing(readFileSync(pkg, 'utf8'), meta.license)
      if (
        file !== actual.id + '.tmplugin' ||
        Object.keys(meta).length !== Object.keys(actual).length ||
        Object.entries(actual).some(([k, v]) => v !== meta[k])
      )
        throw Error('Review metadata mismatch ' + file)
      return actual
    })
    const json = JSON.stringify(entries, null, 2) + '\n'
    parseIndex(json)
    writeFileSync(destination, json, { flag: 'wx' })
    console.log('Reviewed packages', entries.length)
    return
  }
  let raw = st.isDirectory() ? bundleDirectory(path) : readFileSync(path, 'utf8')
  if (action === 'build' || (action === 'stage' && st.isDirectory() && existsSync(join(path, 'main.ts')))) {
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
  if (action === 'submit') {
    if (!st.isFile() || !destination || !output)
      throw Error('Choose a signed package, new folder and license')
    const entry = listing(raw, output)
    mkdirSync(destination)
    const target = join(destination, pkg.id + '.tmplugin')
    writeFileSync(target, raw, { flag: 'wx' })
    writeFileSync(target + '.json', JSON.stringify(entry, null, 2) + '\n', { flag: 'wx' })
    const review = [
      '# ' + pkg.id + ' ' + pkg.version,
      '',
      '- License ' + entry.license,
      '- SHA-256 ' + entry.digest,
      '- Ed25519 ' + entry.signer,
      '- Source URL and revision …',
      '- Test instructions …',
      '- Permissions and justification …',
      '',
      '~~~json',
      JSON.stringify(pkg.permissions ?? {}, null, 2),
      '~~~',
      '',
      '- [ ] Verify author fingerprint independently',
      '- [ ] Compare the package with reviewed sources',
      '- [ ] Verify permission denial, update and rollback',
      '- [ ] Check the license and remove secrets',
      ''
    ]
    writeFileSync(join(destination, 'REVIEW.md'), review.join('\n'), { flag: 'wx' })
    return
  }
  if (action === 'inspect') {
    console.log(
      JSON.stringify({ ...summary(pkg), digest: pkg.digest, files: Object.keys(pkg.files).sort() }, null, 2)
    )
    return
  }
  if (action === 'stage') {
    if (!destination) throw Error('Choose a new profile directory')
    mkdirSync(destination, { mode: 0o700 })
    const store = new PluginPackages(join(destination, 'plugin-packages'))
    store.install(store.preview(raw).digest)
    writeFileSync(join(destination, 'plugin-state.json'), JSON.stringify({ version: 1, disabled: ['files'] }))
    console.log('Preview profile', destination)
  }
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
