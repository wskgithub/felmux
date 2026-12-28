import { validAgentArgs } from '../../src/shared/validation/agents'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_SETTINGS as base, type AppSettings } from '../../src/shared/types'
import { BUILTIN_THEMES } from '../../src/shared/themes'
import { settingsWriter, type SaveState } from '../../src/shared/settingsWriter'
import { findSettings } from '../../src/shared/settingIndex'

test('设置可用两种语言、半角全角和别名查找，空查询不展开列表', () => {
  for (const word of ['idle', '休眠', 'ＩＤＬＥ', 'idle-minutes']) {
    assert.equal(findSettings(word)[0]?.target, 'idleMinutes')
  }
  assert.equal(findSettings('按需')[0]?.target, 'gpuOnDemand')
  assert.equal(findSettings('osc52')[0]?.target, 'osc52Copy')
  assert.equal(findSettings('nightfall')[0]?.target, 'darkTheme')
  assert.equal(findSettings('diagnostics')[0]?.page, 'about')
  assert.equal(findSettings('backup')[0]?.target, 'backup')
  assert.equal(findSettings('safe mode')[0]?.target, 'safeStart')
  assert.equal(findSettings('health')[0]?.target, 'health')
  const all = findSettings('', true)
  const keys = all.map((hit) => hit.target ?? hit.page)
  assert.equal(keys.length, new Set(keys).size)
  for (const key of Object.keys(base)) {
    if (['connections', 'customAgents', 'hiddenAgents', 'profileShortcuts', 'importedThemes'].includes(key))
      continue
    assert.ok(keys.includes(key as keyof AppSettings), key)
  }
  assert.deepEqual(findSettings('   '), [])
  assert.deepEqual(findSettings('zzyyxx'), [])
})

test('新增配色按深浅独立选择，旧的默认值保持不变', () => {
  assert.deepEqual([base.darkTheme, base.lightTheme], ['mocha', 'latte'])
  assert.equal(BUILTIN_THEMES.find((t) => t.id === 'builtin/felmux/nightfall')?.type, 'dark')
  assert.equal(BUILTIN_THEMES.find((t) => t.id === 'builtin/felmux/daybreak')?.type, 'light')
})

test('连续设置按顺序提交，较早的响应不能盖掉后续输入，副作用等待确认', async () => {
  let release!: () => void
  const wait = new Promise<void>((resolve) => {
    release = resolve
  })
  const writes: Partial<AppSettings>[] = []
  const frames: [number, boolean, SaveState][] = []
  let stored = base
  const writer = settingsWriter(
    base,
    async (patch) => {
      writes.push(patch)
      await wait
      stored = { ...stored, ...patch }
      return stored
    },
    (s, state, draft) => frames.push([draft.fontSize, s.autoWorkspace, state])
  )
  const a = writer.save({ fontSize: 15 })
  const b = writer.save({ fontSize: 16, autoWorkspace: true })
  await Promise.resolve()
  assert.deepEqual(writes, [{ fontSize: 15 }])
  release()
  await Promise.all([a, b])
  assert.deepEqual(frames, [
    [15, false, 'saving'],
    [16, false, 'saving'],
    [16, false, 'saving'],
    [16, true, 'saved']
  ])
})

test('失败可重试，新值覆盖旧错误，SSH 草稿不混入全局重试', async () => {
  let fail = true
  let visible = base
  let state: SaveState = 'idle'
  const writer = settingsWriter(
    base,
    async (patch) => {
      if (fail) throw Error('read-only')
      return { ...base, ...patch }
    },
    (s, status) => {
      visible = s
      state = status
    }
  )
  await assert.rejects(writer.save({ theme: 'light', fontSize: 15 }))
  assert.equal(visible.theme, base.theme)
  assert.equal(state, 'error')
  await assert.rejects(writer.save({ connections: [] }))
  fail = false
  await writer.save({ fontSize: 16 })
  assert.deepEqual(writer.failedPatch(), { theme: 'light' })
  await writer.save(writer.failedPatch()!)
  assert.equal(state, 'saved')
  assert.equal(visible.theme, 'light')
  assert.equal(writer.failedPatch(), undefined)
  fail = true
  await assert.rejects(writer.save({ fontSize: 20 }))
  writer.dismiss()
  assert.equal(writer.failedPatch(), undefined)
  assert.equal(state, 'idle')
})

test('新 SSH 连接只在写入成功后才可编辑和连接', async () => {
  const counts: number[] = []
  const connections = [
    { id: 'ssh-fixture', name: 'Local', host: 'localhost', user: '', port: '', keepAlive: true }
  ]
  const writer = settingsWriter(
    base,
    async (patch) => ({ ...base, ...patch }),
    (_, __, draft) => counts.push(draft.connections.length)
  )
  await writer.save({ connections })
  assert.deepEqual(counts, [0, 1])
})

test('Agent 参数在设置页和持久化层使用相同的输入范围', () => {
  assert.equal(validAgentArgs(['/opt/code', '--key=a:b', '@me', 'a'.repeat(200)]), true)
  assert.equal(validAgentArgs(Array(8).fill('x')), true)
  for (const invalid of [
    null,
    [],
    Array(1),
    Array(9).fill('x'),
    [''],
    [false],
    ['a'.repeat(201)],
    ['$(id)'],
    ['a b'],
    ['cmd;'],
    ['x\n']
  ]) {
    assert.equal(validAgentArgs(invalid), false)
  }
})
