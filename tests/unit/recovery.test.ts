import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, mkdtempSync, readdirSync, rmSync, writeFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SettingsStore, DEFAULT_SETTINGS } from '../../src/main/settings/settings'
import { SafeStart } from '../../src/main/settings/recovery'
import { transferSettings, parseTransfer, transferVersion } from '../../src/shared/validation/transfer'

test('升级恢复点、上次保存值和导入前存档独立，损坏的配置不会覆盖备份', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'recovery-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'settings.json')
  writeFileSync(file, JSON.stringify({ fontSize: 16 }))
  const settings = new SettingsStore()
  settings.load(dir, '1.5')
  settings.set({ fontSize: 19 })
  const at = settings.checkpoint()
  settings.set({ fontSize: 21 })
  settings.load(dir, '1.5')
  const points = settings.recoveryState().points
  assert.equal(points.find((p) => p.kind === 'upgrade')?.settings.fontSize, 16)
  assert.equal(points.find((p) => p.kind === 'previous')?.settings.fontSize, 19)
  assert.equal(points.find((p) => p.kind === 'import')?.at, at)
  assert.equal(statSync(join(dir, 'settings.import.json')).mode & 0o777, 0o600)
  settings.load(dir, '1.6')
  assert.equal(settings.recoveryState().points.find((p) => p.kind === 'upgrade')?.settings.fontSize, 21)
  writeFileSync(file, '{')
  settings.load(dir, '1.6')
  assert.equal(settings.damaged, true)
  assert.equal(readFileSync(file, 'utf8'), '{')
  assert.equal(settings.get().fontSize, 21)
  settings.set({ fontSize: 14 })
  assert.equal(settings.damaged, false)
  assert.equal(
    readFileSync(
      join(
        dir,
        readdirSync(dir).find((s) => s.startsWith('settings.json.invalid-'))!
      ),
      'utf8'
    ),
    '{'
  )
  const safe = new SafeStart(dir)
  assert.equal(safe.set(true), true)
  assert.equal(new SafeStart(dir).queued, true)
  assert.equal(safe.set(false), false)
})

test('便携配置只迁移允许的字段，按需携带自定义 Agent 和自定义配色', () => {
  const customAgents = [{ id: 'c-private', name: 'agent', argv: ['tool', 'sensitive'] }]
  const settings = {
    ...DEFAULT_SETTINGS,
    customAgents,
    historyExclusions: 'local-only',
    commandHistory: true,
    groupBroadcast: true,
    darkTheme: 'custom',
    shortcuts: { newTab: 'Ctrl+Shift+Y' }
  }
  const out = transferSettings(
    settings,
    [{ id: 'custom', builtin: false, type: 'dark', name: 'Test' }],
    false
  )
  const doc = { format: transferVersion, settings: out, workspaces: [], plugins: [] }
  const raw = JSON.stringify(doc)
  assert.doesNotMatch(raw, /sensitive|connections|local-only|groupBroadcast|commandHistory|customAgents/)
  assert.equal(parseTransfer(raw).patch.importedThemes?.[0].id, 'custom')
  assert.deepEqual(
    parseTransfer(JSON.stringify({ ...doc, settings: transferSettings(settings, [], true) })).patch
      .customAgents,
    customAgents
  )
  for (const patch of [
    { connections: [] },
    { fontSize: -1 },
    { commandHistory: true },
    { customAgents: [{ ...customAgents[0], argv: ['"'] }] }
  ]) {
    assert.throws(() => parseTransfer(JSON.stringify({ ...doc, settings: { ...out, ...patch } })))
  }
  assert.throws(() => parseTransfer(JSON.stringify({ ...doc, format: 'unknown' })))
  assert.throws(() => parseTransfer(' '.repeat(2097153)))
})
