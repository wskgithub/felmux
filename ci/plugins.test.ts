import { compareVersions, activationState, allowedMethod } from '../src/shared/pluginRuntime'
import type { PluginInfo } from '../src/shared/types'
import { PluginOutput } from '../src/shared/pluginOutput'
import { PluginStateStore } from '../src/main/pluginState'
import { PluginPermStore } from '../src/main/pluginPerms'
import { readGit, readSystem } from '../src/main/pluginInsights'
import { execFileSync } from 'node:child_process'
import { PluginRegistry } from '../src/main/plugins'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs, { mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { PluginPackages, parsePackage, bundleDirectory } from '../src/main/pluginPackages'

const manifest = {
  apiVersion: 2,
  id: 'sample',
  name: 'Example',
  version: '1.0.0',
  entry: 'main.js',
  panel: { title: 'Example' }
}
const pack = (change = {}, files = { 'main.js': 'termManager.init("sample")' }) =>
  JSON.stringify({
    format: 1,
    files: { 'manifest.json': JSON.stringify({ ...manifest, ...change }), ...files }
  })

test('catalog updates compare numeric versions and prerelease identifiers', () => {
  assert.ok(compareVersions('2.0.0', '2.0.0-rc.4') > 0)
  assert.ok(compareVersions('1.2.0', '1.10.0') < 0)
  assert.ok(compareVersions('1.1.0-rc.10', '1.1.0-rc.9') > 0)
  assert.equal(compareVersions('1.1.0', '1.1.0'), 0)
})
test('package preview is inert, install is bound to the reviewed bytes and removal keeps manual plugins untouched', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm-pack-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new PluginPackages(root)
  const preview = store.preview(pack())
  assert.equal(preview.id, 'sample')
  assert.equal(store.list().length, 0)
  assert.throws(() => store.install('stale'))
  store.install(preview.digest)
  assert.equal(store.list()[0].version, '1.0.0')
  assert.throws(() => store.install(preview.digest))
  const update = store.preview(pack({ version: '1.1.0' }))
  assert.equal(update.previous, '1.0.0')
  store.install(update.digest)
  assert.throws(() => store.remove('sample', preview.digest))
  assert.equal(parsePackage(readFileSync(join(root, 'sample.tmplugin'), 'utf8')).version, '1.1.0')
  store.remove('sample', update.digest)
  assert.equal(store.list().length, 0)
})
test('every packaged module can resolve its static imports before installation', () => {
  const data = (files: Record<string, string>) =>
    JSON.stringify({ format: 1, files: { 'manifest.json': JSON.stringify(manifest), ...files } })
  for (const code of [
    "import './missing.js'",
    "export * from './lost.mjs'",
    "import('./lost.mjs')",
    "import 'unknown'",
    'const bad = ;'
  ]) {
    assert.throws(() => parsePackage(data({ 'main.js': code })))
  }
  assert.doesNotThrow(() =>
    parsePackage(data({ 'main.js': "import './lib/a.js'", 'lib/a.js': "export * from '../main.js'" }))
  )
})

test('review rollback after restart, reject stale requests and clear backup on removal', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm-backup-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const a = new PluginPackages(root)
  const v1 = a.preview(pack())
  a.install(v1.digest)
  const v2 = a.preview(pack({ version: '1.1.0', permissions: { terminal: ['input'] } }))
  a.install(v2.digest)
  const b = new PluginPackages(root)
  assert.throws(() => b.reviewPrevious('sample', v1.digest))
  const preview = b.reviewPrevious('sample', v2.digest)
  assert.equal(preview.version, '1.0.0')
  assert.equal(preview.previous, '1.1.0')
  assert.equal(preview.digest, v1.digest)
  b.install(preview.digest)
  assert.equal(b.list()[0].digest, v1.digest)
  assert.equal(b.reviewPrevious('sample', v1.digest).digest, v2.digest)
  b.remove('sample', v1.digest)
  b.install(b.preview(pack()).digest)
  assert.throws(() => b.reviewPrevious('sample', v1.digest))
})
test('unknown contracts, duplicate capabilities and unsafe or oversized resources fail closed', () => {
  for (const patch of [
    { apiVersion: 3 },
    { id: '../abc' },
    { entry: 'other.js' },
    { activation: 'later' },
    { suspendAfter: -1 },
    { suspendAfter: 5, activation: 'startup' },
    { version: '1' },
    { permissions: { terminal: ['output', 'output'] } },
    { permissions: { terminal: ['run'] } },
    { permissions: { fs: ['root'] } },
    { permissions: { conect: [] } },
    { permissions: { connect: ['http://example.com'] } }
  ]) {
    assert.throws(() => parsePackage(pack(patch)), JSON.stringify(patch))
  }
  for (const path of ['../escape.js', '/tmp/a.js', 'a/../b.js', 'logo.exe', '__tmplug_bridge__.js']) {
    assert.throws(() => parsePackage(pack({}, { 'main.js': 'ok', [path]: 'bad' })))
  }
  assert.throws(() => parsePackage(pack({}, { 'main.js': 'x'.repeat(1_000_001) })))
  const p = parsePackage(pack({ permissions: { terminal: ['tabs', 'output'] } }))
  assert.equal(p.activation, 'panel')
  assert.deepEqual(p.permissions?.terminal, ['tabs', 'output'])
})
test('folder and distributed package share the same contract and cannot follow external links', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm-folder-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  writeFileSync(join(root, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(root, 'main.js'), 'test')
  assert.equal(parsePackage(bundleDirectory(root)).files['main.js'], 'test')
  symlinkSync(join(root, 'main.js'), join(root, 'other.js'))
  assert.throws(() => bundleDirectory(root))
})
test('registry keeps official IDs, surfaces broken folders and changes identity on edits', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm-scan-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const user = join(root, 'plugins'),
    builtin = join(root, 'official')
  for (const [base, id] of [
    [user, 'sample'],
    [user, 'unique'],
    [builtin, 'sample']
  ]) {
    const dir = join(base, id)
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ ...manifest, id }))
    writeFileSync(join(dir, 'main.js'), 'initial')
  }
  mkdirSync(join(user, 'broken'))
  const reg = new PluginRegistry()
  reg.load(root, builtin)
  const find = (id: string) => reg.list().find((p) => p.id === id)!
  assert.equal(find('sample').builtin, true)
  assert.deepEqual(
    reg
      .diagnostics()
      .map((i) => i.reason)
      .sort(),
    ['duplicate', 'invalid']
  )
  const old = find('unique').requestId
  writeFileSync(join(user, 'unique', 'main.js'), 'const updated = true')
  reg.refresh()
  assert.notEqual(old, find('unique').requestId)
  assert.equal(find('unique').activation, 'panel')
  assert.throws(() => reg.packages.preview(pack()))
})
test('session permission choices restrict each bridge and expire on reload', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm-grants-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new PluginPermStore()
  store.load(root)
  const reg = new PluginRegistry(store)
  reg.load(root, root)
  const pkg = reg.packages.preview(
    pack({
      permissions: { terminal: ['tabs', 'input'], connect: ['https://example.org'], fs: ['read', 'write'] }
    })
  )
  reg.packages.install(pkg.digest)
  reg.refresh()
  const key = reg.list()[0].requestId!
  assert.ok(
    reg.decide('sample', key, true, { omit: ['input', 'write', 'https://example.org'], session: true })
  )
  assert.deepEqual(reg.effectiveFs('sample'), ['read'])
  assert.deepEqual(reg.effectiveConnect('sample'), [])
  assert.equal(allowedMethod(reg.list()[0], 'terminals.write', []), false)
  assert.equal(allowedMethod(reg.list()[0], 'tabs.list', []), true)
  store.load(root)
  assert.equal(reg.list()[0].permDecision?.decided, false)
  assert.ok(reg.decide('sample', key, true, { omit: ['input'], session: false }))
  store.load(root)
  assert.equal(allowedMethod(reg.list()[0], 'terminals.write', []), false)
})
test('read-only project signals follow a real repository with spaces', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm git-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const git = (...args: string[]) =>
    execFileSync(
      'git',
      ['-c', 'user.email=demo@example.org', '-c', 'user.name=Demo', '-c', 'commit.gpgsign=false', ...args],
      { cwd: root }
    )
  git('init', '-q', '-b', 'demo')
  writeFileSync(join(root, 'notes'), 'before')
  git('add', 'notes')
  git('commit', '-qm', 'first snapshot')
  writeFileSync(join(root, 'notes'), 'after')
  const result = await readGit(root)
  assert.match(result.status, /demo/)
  assert.match(result.status, /notes/)
  assert.match(result.history, /first snapshot/)
  assert.match(result.diff, /\+after/)
  const stats = await readSystem()
  assert.ok(stats.total > 0 && stats.free >= 0 && stats.cores >= 1)
})
test('100 cycles of install, enable, change, rollback and removal leave no registrations or grants', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm-cycles-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const perms = new PluginPermStore()
  perms.load(root)
  const states = new PluginStateStore()
  states.load(root)
  const reg = new PluginRegistry(perms, states)
  const builtin = join(root, 'builtin')
  mkdirSync(builtin)
  reg.load(root, builtin)
  const safe = new PluginRegistry(perms, states, true)
  safe.load(root, builtin)
  for (let i = 0; i < 100; i++) {
    const current = reg.packages.preview(pack({ permissions: { terminal: ['input'] } }))
    reg.packages.install(current.digest)
    reg.refresh()
    safe.refresh()
    assert.equal(safe.list().length, 0)
    assert.ok(reg.decide('sample', reg.list()[0].requestId!, true))
    assert.ok(reg.acceptsEntry('sample', 'main.js'))
    const update = reg.packages.preview(pack({ version: '1.0.1', permissions: { terminal: ['tabs'] } }))
    reg.packages.install(update.digest)
    reg.refresh()
    assert.equal(reg.list()[0].permDecision?.decided, false)
    states.setDisabled('sample', true)
    assert.equal(reg.acceptsEntry('sample', 'main.js'), false)
    states.setDisabled('sample', false)
    reg.packages.install(reg.packages.reviewPrevious('sample', update.digest).digest)
    reg.refresh()
    assert.equal(reg.list()[0].version, '1.0.0')
    perms.clear('sample')
    reg.packages.remove('sample', current.digest)
    reg.refresh()
    assert.equal(reg.list().length, 0)
    assert.equal(reg.packages.canRollback('sample'), false)
  }
})
test('lazy panels request access on first open, denied terminal grants never execute', () => {
  const p: PluginInfo = {
    ...parsePackage(pack({ permissions: { terminal: ['tabs', 'output'] } })),
    profiles: [],
    commands: [],
    themes: [],
    requestId: 'v1',
    permDecision: { hosts: [], granted: [], fs: [], fsGranted: [], decided: false }
  }
  assert.equal(activationState(p, false), 'idle')
  assert.equal(activationState(p, true), 'prompt')
  p.permDecision!.decided = true
  assert.equal(activationState(p, true), 'running')
  assert.ok(allowedMethod(p, 'sub', []))
  assert.ok(!allowedMethod(p, 'terminals.write', []))
  assert.ok(!allowedMethod(p, 'tabs.create', []))
  assert.ok(!allowedMethod(p, 'constructor', []))
  p.permDecision!.denied = true
  assert.equal(activationState(p, true), 'denied')
  assert.ok(!allowedMethod(p, 'sub', []))
  assert.ok(!allowedMethod(p, 'on', ['tab-activated']))
  assert.equal(activationState({ ...p, disabled: true }, true), 'disabled')
})
test('live plugin output batches independently, bounds backlog, and cancels pending deliveries', () => {
  const deliveries: Array<[string, number]> = []
  const q = new PluginOutput((data, dropped) => deliveries.push([data, dropped]))
  q.push('ab')
  q.push('cd')
  assert.equal(deliveries.length, 0)
  q.flush()
  assert.deepEqual(deliveries, [['abcd', 0]])
  for (let i = 0; i < 150; i++) q.push('x'.repeat(1024))
  q.push('😀end')
  q.flush()
  assert.equal(deliveries[1][0].length, 65536)
  assert.ok(deliveries[1][0].endsWith('😀end'))
  assert.equal(deliveries[1][1], 150 * 1024 + 5 - 65536)
  for (let i = 0; i < 5000; i++) q.push('😀'.repeat(16))
  q.push('x')
  q.flush()
  assert.deepEqual(deliveries[2], ['😀'.repeat(32767) + 'x', 160001 - 65535])
  q.push('after')
  q.flush()
  assert.deepEqual(deliveries[3], ['after', 0])
  q.push('not delivered')
  q.dispose()
  q.flush()
  assert.equal(deliveries.length, 4)
})
test('broken package store is diagnosed without preventing other plugins from loading', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm-invalid-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const path = join(root, 'plugin-packages')
  writeFileSync(path, 'invalid')
  const store = new PluginPackages(path)
  assert.equal(store.list().length, 0)
  assert.equal(store.issues[0].reason, 'invalid')
})

test('plugin startup tolerates a blocked developer directory in normal and safe mode', (t) => {
  const data = mkdtempSync(join(tmpdir(), 'tm-start-'))
  t.after(() => rmSync(data, { recursive: true, force: true }))
  const builtin = join(data, 'builtin')
  mkdirSync(join(builtin, 'sample'), { recursive: true })
  writeFileSync(join(builtin, 'sample', 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(join(builtin, 'sample', 'main.js'), 'void 0')
  writeFileSync(join(data, 'plugins'), 'keep this file')
  for (const safe of [true, false]) {
    const reg = new PluginRegistry(undefined, undefined, safe)
    reg.load(data, builtin)
    assert.equal(reg.list()[0].id, 'sample')
    assert.equal(readFileSync(join(data, 'plugins'), 'utf8'), 'keep this file')
    if (!safe) assert.ok(reg.diagnostics().some((issue) => issue.source === 'plugins/'))
  }
})

test('unreadable or corrupt plugin preferences keep the terminal available without reviving disabled scripts', (t) => {
  const data = mkdtempSync(join(tmpdir(), 'tm-prefs-'))
  t.after(() => rmSync(data, { recursive: true, force: true }))
  const builtin = join(data, 'builtin')
  mkdirSync(builtin)
  const grants = new PluginPermStore(),
    state = new PluginStateStore()
  const reg = new PluginRegistry(grants, state)
  reg.load(data, builtin)
  reg.packages.install(reg.packages.preview(pack()).digest)
  const prefs = ['plugin-permissions.json', 'plugin-state.json']
  for (const file of prefs) mkdirSync(join(data, file))
  for (const broken of ['directory', 'truncated', 'bad-schema']) {
    for (const file of prefs) {
      const path = join(data, file)
      if (broken === 'truncated') rmSync(path, { recursive: true })
      if (broken !== 'directory') writeFileSync(path, broken === 'truncated' ? '{' : '{}')
    }
    grants.load(data)
    state.load(data)
    reg.refresh()
    assert.ok(reg.list()[0].disabled)
    assert.equal(reg.acceptsEntry('sample', 'main.js'), false)
    assert.deepEqual(
      reg
        .diagnostics()
        .map((p) => p.source)
        .sort(),
      prefs
    )
    assert.throws(() => state.setDisabled('sample', false))
    assert.throws(() => grants.decide('sample', 'test', [], ['read'], true))
  }
  rmSync(join(data, 'plugin-state.json'))
  state.load(data)
  reg.refresh()
  assert.equal(reg.acceptsEntry('sample', 'main.js'), true)
  reg.packages.install(
    reg.packages.preview(pack({ version: '1.1.0', permissions: { terminal: ['input'] } })).digest
  )
  reg.refresh()
  assert.ok(reg.list()[0].disabled)
  assert.equal(reg.acceptsEntry('sample', 'main.js'), false)
  assert.equal(reg.resource('sample', 'main.js'), undefined)
  assert.throws(() => grants.clear('sample'))
  rmSync(join(data, 'plugin-permissions.json'))
  grants.load(data)
  state.load(data)
  reg.refresh()
  assert.deepEqual(reg.diagnostics(), [])
  assert.equal(reg.list()[0].disabled, undefined)
})

test('failed update or removal keeps both the running plugin and its previous working version', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm-install-fail-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new PluginPackages(root)
  const first = store.preview(pack())
  store.install(first.digest)
  const current = store.preview(pack({ version: '1.1.0' }))
  store.install(current.digest)
  const next = store.preview(pack({ version: '1.2.0' }))
  // Simulate a filesystem failure when committing the new package, after staging.
  const rename = fs.renameSync
  const failure = t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (to === join(root, 'sample.tmplugin')) throw new Error('cannot commit update')
    rename(from, to)
  })
  assert.throws(() => store.install(next.digest), /cannot commit update/)
  failure.mock.restore()
  const unlink = fs.unlinkSync
  const removeFailure = t.mock.method(fs, 'unlinkSync', (path: fs.PathLike) => {
    if (path === join(root, 'sample.tmplugin')) throw new Error('cannot remove package')
    unlink(path)
  })
  assert.throws(() => store.remove('sample', current.digest), /cannot remove package/)
  removeFailure.mock.restore()
  const reopened = new PluginPackages(root)
  assert.equal(reopened.list()[0].digest, current.digest)
  assert.equal(reopened.reviewPrevious('sample', current.digest).digest, first.digest)
  assert.deepEqual(fs.readdirSync(root).sort(), ['sample.tmplugin', 'sample.tmplugin.previous'])
})

test('session-only choices and their removal work without any write to the permission store', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'tm-session-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const store = new PluginPermStore()
  store.load(root)
  for (const allow of [true, false]) {
    store.decide('sample', 'v1', [], ['read'], allow, { session: true, omit: [] })
    assert.equal(store.get('sample', 'v1')?.session, true)
    assert.deepEqual(fs.readdirSync(root), [])
    store.clear('sample')
    assert.equal(store.get('sample', 'v1'), undefined)
    assert.deepEqual(fs.readdirSync(root), [])
  }
})

if (process.env.TM_BENCH_PLUGINS === '1') {
  test('a fragmented output burst retains the newest text without stalling the renderer', () => {
    const deliveries: [string, number][] = []
    const queue = new PluginOutput((text, lost) => deliveries.push([text, lost]))
    const input = 'abcd'.repeat(32768)
    const start = performance.now()
    for (const ch of input) queue.push(ch)
    queue.flush()
    const ms = performance.now() - start
    assert.deepEqual(deliveries, [[input.slice(-65536), 65536]])
    console.log('PLUGIN_FRAGMENT_MS', ms.toFixed(2))
    assert.ok(ms < 500, 'fragmented output blocked for half a second')
  })
  for (const source of ['plugins', 'plugin-packages']) {
    test('warm plugin refresh: ' + source, (t) => {
      const root = mkdtempSync(join(tmpdir(), 'tm-registry-bench-'))
      t.after(() => rmSync(root, { recursive: true, force: true }))
      const dir = join(root, source)
      mkdirSync(dir)
      const code = '/*' + 'x'.repeat(64000) + '*/'
      for (let i = 0; i < 24; i++) {
        const id = 'helper-' + i
        const files = { 'main.js': code, 'manifest.json': JSON.stringify({ ...manifest, id }) }
        if (source === 'plugins') {
          mkdirSync(join(dir, id))
          for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, id, name), content)
        } else {
          writeFileSync(join(dir, id + '.tmplugin'), JSON.stringify({ format: 1, files }))
        }
      }
      const registry = new PluginRegistry()
      const builtin = join(root, 'builtin')
      mkdirSync(builtin)
      registry.load(root, builtin)
      const times: number[] = []
      for (let i = 0; i <= 30; i++) {
        const start = performance.now()
        registry.refresh()
        assert.equal(registry.list().length, 24)
        if (i) times.push(performance.now() - start)
      }
      times.sort((a, b) => a - b)
      console.log('PLUGIN_REFRESH_MS', source, 'p50', times[15].toFixed(2), 'p95', times[28].toFixed(2))
    })
  }
}
