import { idleCandidates, memoryIsLow } from '../../src/shared/idleTabs'
import '../unit/settings.test'
import '../unit/renderer-writes'
import '../unit/file-links'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { beginCommand, clearHistory, enableHistory, getRecent } from '../../src/renderer/src/commands/history'
import { KeyModes, setKeyMode } from '../../src/shared/keyModes'
import { connections, sshProfile } from '../../src/shared/ssh'
import { OutputQueue } from '../../src/main/terminal/outputQueue'
import { replayScreen } from '../../src/main/terminal/replayScreen'
import { activeProject, copyProject, projectRoot, clearSnapshots, portable, rotateSnapshot, saveSnapshot, snapshots, type Workspace } from '../../src/renderer/src/workspaces/workspaceData'
import { readLine, terminalRows } from '../../src/renderer/src/search/searchRows'
import { selection } from '../../src/renderer/src/workspaces/WorkspacePreview'

import { decodeOsc52 } from '../../src/renderer/src/terminal/osc52'
import { singleDeviceReplies } from '../e2e/suites/deviceReplies'

import { OutputBurst } from '../../src/renderer/src/terminal/gpuDemand'
import { gpuTargets } from '../../src/renderer/src/terminal/gpuPanes'

test('普通回显不触发加速，持续写入和突发多行输出触发加速', () => {
  const burst = new OutputBurst(0)
  for (let i = 0; i < 20; i++) assert.equal(burst.update(200 * i, i), false)
  for (let i = 0; i < 7; i++) assert.equal(burst.update(4000 + 5 * i, 20), false)
  assert.equal(burst.update(4040, 20), true)
  assert.equal(burst.update(5000, 28), true)
  assert.equal(burst.update(5500, 1), false)
})

test('GPU 名额优先分给焦点和可见分屏，放大后只保留一个存活的后台窗格', () => {
  const tabs = [...'abcdefg'].map(id => ({ id, title: id, profileId: 'bash' }))
  const panes = [...'1234567'].map(id => ({ id, x: 0, y: 0, cols: 10, rows: 2 }))
  const recent = new Set(['closed', 'b', 'c'])
  const split = gpuTargets('a', '7', tabs, { a: panes }, recent)
  assert.deepEqual([...split], ['7', '1', '2', '3', '4', '5'])
  const zoomed = panes.map(p => ({ ...p, zoomed: p.id === '3' }))
  assert.deepEqual([...gpuTargets('a', '7', tabs, { a: zoomed }, recent)], ['3', 'b'])
  assert.deepEqual([...gpuTargets('a', undefined, tabs.slice(0, 3), {}, recent)], ['a', 'b', 'c'])
  assert.equal(gpuTargets('', undefined, [], {}, recent).size, 0)
})

test('OSC 52 按 UTF-8 字节数限制剪贴板，忽略查询、非法编码和超限载荷', () => {
  for (const data of ['?', 'c;?', 'c;', 'c;%%%', 'c;AAAA===', 'no-separator']) {
    assert.equal(decodeOsc52(data), undefined)
  }
  const exact = '终'.repeat(349525) + '!'
  assert.equal(Buffer.byteLength(exact), 1 << 20)
  for (const suffix of ['', 'a', 'ab', 'abc']) {
    const b64 = Buffer.from(exact + suffix).toString('base64')
    for (const text of [b64, b64.replace(/=+$/, '')]) {
      const decoded = decodeOsc52('c;' + text)
      // 不把大段剪贴板内容打印到失败日志。
      assert.ok(suffix ? decoded === undefined : decoded === exact)
    }
  }
})

const reply = '\x1b[1;1R\x1b[0n\x1b[?1;2'
assert.ok(singleDeviceReplies(reply + 'cz', 1))
assert.ok(singleDeviceReplies(reply + ';4cz', 1))
assert.ok(!singleDeviceReplies(reply + ';4c', 1))
assert.ok(!singleDeviceReplies(reply + 'c\x1b[?1;2cz', 1))
assert.ok(!singleDeviceReplies(reply + ';4cz', 2))
assert.ok(!singleDeviceReplies(reply + ';cz', 1))

const keys = new KeyModes('0,1:0,2')
setKeyMode(keys.normal, '=', 4, 2)
assert.equal(keys.encode(), '0,5:0,2')
setKeyMode(keys.normal, '<', 1)
assert.equal(keys.encode(), '0:0,2')
assert.equal(new KeyModes('0,32:1').encode(), '0:0')
const fields = '1 2 0 1 0 1 1 2 0 3 0 1 0'.split(' ')
const screen = replayScreen(fields, 3, keys, ['history', 'vim', 'line'], ['normal', 'prompt'])
assert.ok(screen.includes('history\r\nnormal\r\nprompt'))
assert.ok(screen.includes('\x1b[?1049h\x1b[Hvim\r\nline\x1b[=0u\x1b[>2u'))
assert.ok(screen.endsWith('\x1b[?1002h\x1b[?2004h\x1b[?1004h\x1b[?1006h'))
assert.ok(!screen.includes('\x1b[?u'))
assert.ok(replayScreen(fields, 0, keys, ['vim'], []).startsWith('\x1b[?1049h'))

const ssh = { id: 'ssh-11111111-2222-3333-4444-555555555555', name: 'test', host: '::1',
  port: '2222', user: 'me', keepAlive: false }
assert.deepEqual(connections([{ ...ssh, password: 'not-saved', args: ['extra'] }, ssh]), [ssh])
assert.deepEqual(sshProfile(ssh, true).args, ['-p', '2222', '-l', 'me', '--', '::1'])
for (const invalid of [{ host: '-bad' }, { host: 'name --flag' }, { user: 'a\nb' }, { port: '65536' }])
  assert.equal(connections([{ ...ssh, ...invalid }]).length, 0)

const events: unknown[][] = []
const q = new OutputQueue((...args) => events.push(args))
q.setVisible(['fg'])
q.forward('term:data', 'bg', 'x'.repeat(16400))
q.flush()
q.forward('term:data', 'bg', 'a')
q.parsed('bg', 0)
q.flush(false)
assert.equal(events.length, 1)
q.forward('term:data', 'fg', 'f')
assert.equal(events[1][2], 'f')
q.parsed('bg', Number(events[0][3]))
q.flush(false)
q.forward('term:data', 'bg', 'b')
q.forward('term:exit', 'bg')
assert.deepEqual(events.slice(2).map(([channel, , text]) => [channel, text]),
  [['term:data', 'a'], ['term:data', 'b'], ['term:exit', undefined]])
q.forward('term:data', 'bg', 'stale')
q.reset()
q.flush()
assert.equal(events.length, 5)

test('首屏订阅前按顺序保留输出、布局和退出，大块输出只暂停一次', () => {
  const sent: unknown[][] = []
  const queue = new OutputQueue((...event) => sent.push(event))
  let pauses = 0, resumes = 0
  queue.beginStartup(() => {
    pauses++
    return () => { resumes++ }
  })
  const burst = 'a'.repeat(256 * 1024)
  queue.forward('term:data', 'fg', 'first')
  queue.forward('term:panes', 'fg', [])
  assert.equal(pauses, 0)
  queue.forward('term:data', 'fg', burst)
  queue.forward('term:exit', 'fg', 0)
  queue.setVisible(['fg'])
  assert.deepEqual([sent.length, pauses, resumes], [0, 1, 0])
  queue.finishStartup()
  queue.finishStartup()
  assert.deepEqual(sent, [
    ['term:data', 'fg', 'first'], ['term:panes', 'fg', []],
    ['term:data', 'fg', burst], ['term:exit', 'fg', 0]
  ])
  assert.equal(resumes, 1)
})

test('首屏中断后丢弃旧消息并恢复读取，新界面可正常接收数据', () => {
  const sent: unknown[][] = []
  const queue = new OutputQueue((...event) => sent.push(event))
  let pauses = 0, resumes = 0
  queue.beginStartup(() => {
    pauses++
    return () => { resumes++ }
  })
  for (let i = 0; i < 520; i++) queue.forward('term:panes', 'old', [])
  queue.reset()
  queue.finishStartup()
  queue.beginStartup(() => { throw new Error('small outputs should not pause') })
  queue.forward('term:data', 'new', 'ok')
  queue.finishStartup()
  assert.deepEqual([pauses, resumes], [1, 1])
  assert.deepEqual(sent, [['term:data', 'new', 'ok']])
})

// 窄分屏超过 32 行也应查到前 4096 个字符，回滚区顶部可能只剩半行。
const wrapped = Array.from({ length: 70 }, (_, i) => i === 40 ? 'needle' : 'x'.repeat(64))
const narrow = { length: wrapped.length, type: 'normal' as const, getLine: (i: number) => i < wrapped.length
  ? { isWrapped: i !== 0, translateToString: () => wrapped[i] } : undefined }
assert.equal(readLine(narrow, 0).text, wrapped.join('').slice(0, 4096))
assert.equal(readLine(narrow, 0).end, 64)
const clipped = { ...narrow, getLine: (i: number) => narrow.getLine(i + 1) }
assert.equal([...terminalRows({ buffer: { normal: clipped, active: clipped } })].at(-1)?.text, wrapped.slice(1).join('').slice(0, 4096))
let inspected = 0
const huge = { length: 1_000_000, type: 'normal' as const, getLine: (i: number) => {
  inspected++
  return { isWrapped: false, translateToString: () => 'cmd ' + i }
} }
const term = { buffer: { normal: huge, active: huge } }
assert.deepEqual(Array.from(terminalRows(term, [4, 90, 4, -1, huge.length]), (r) => r.text), ['cmd 90', 'cmd 4'])
assert.ok(inspected <= 4)
assert.deepEqual([...terminalRows(term, [])], [])

const memory = new Map<string, string>()
Object.assign(globalThis, { localStorage: {
  getItem: (k: string) => memory.get(k), setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k)
} })
const workspace: Workspace = { name: 'test', tabs: [{ tab: { id: 't', profileId: 'bash', title: 'mix' },
  directories: ['/a', '/b'], profiles: ['bash', 'zsh'], captions: ['one', 'two'], active: 1, renamed: true,
  layout: '00ab,80x20,0,0{39x20,0,0,0,40x20,40,0,1}' }],
  active: 't', groups: [], width: 800, height: 500, fontFamily: '', fontSize: 14, command: 'echo omitted' }
test('project templates retain whole local tabs and map only complete path segments',()=>{
 const local={...workspace.tabs[0],directories:['/src/app/api','/src/app']}
 const w={...workspace,tabs:[local,{...local,tab:{...local.tab,id:'other'},directories:['/src/app2','/src/app']}]}
 const kept=activeProject(w)
 assert.equal(kept.tabs.length,1)
 assert.equal(kept.command,'')
 assert.equal(projectRoot(kept),'/src/app')
 const other=copyProject(kept,'copy','/new root/')
 assert.deepEqual(other.tabs[0].directories,['/new root/api','/new root'])
 assert.deepEqual(kept.tabs[0].directories,local.directories)
 assert.equal(other.localOnly,true)
 assert.equal(other.command,'')
 for(const root of ['/','relative','/foo/../x','/dir//x','/a/./b']) assert.throws(()=>copyProject(kept,'bad',root))
 assert.equal(projectRoot(w),'/src')
 assert.equal(projectRoot(workspace),undefined)
 assert.equal(projectRoot({...kept,tabs:[{...local,profiles:['ssh','bash']}]}),undefined)
 assert.equal(projectRoot({...kept,tabs:[{...local,directories:['/src/app/../foo','/src/app']}]}),undefined)
})
assert.ok(!portable(workspace).includes('echo omitted'))
const [partial] = selection(workspace.tabs, new Set(['t:0']))
assert.deepEqual([partial.profiles, partial.directories, partial.captions, partial.active, partial.layout],
  [['zsh'], ['/b'], ['two'], 0, ''])
assert.throws(() => portable({ ...workspace, tabs: [{ ...workspace.tabs[0], profiles: ['bash', ssh.id] }] }))
memory.set('term-manager.previous.v1', JSON.stringify([workspace]))
rotateSnapshot(5)
assert.equal(snapshots().length, 1)
saveSnapshot({ ...workspace, name: 'new' }, 5)
assert.equal(snapshots().length, 1)
for (let i = 0; i < 7; i++) saveSnapshot({ ...workspace, width: 900 + i }, 5)
assert.deepEqual(snapshots().map((w) => w.width), [906, 905, 904, 903, 902])
rotateSnapshot(2)
assert.deepEqual(snapshots().map((w) => w.width), [906, 905])
clearSnapshots()
assert.equal(memory.size, 0)
console.log('CORE_OK replay ssh output workspaces snapshots search')

test('跨终端命令按执行顺序去重，迟到的目录查询不能覆盖退出码或恢复已清空记录', async () => {
  enableHistory(true, 0, 'skip')
  const run = (text: string, dir: string | Promise<string>, code: string) => {
    const t = {
      cols: 80, registerMarker: () => ({ line: 0, isDisposed: false, dispose() {} }),
      buffer: { active: { cursorX: 0, cursorY: 0, baseY: 0, getLine: () => ({ isWrapped: false, translateToString: () => text }) } }
    }
    const command = beginCommand(t, () => dir)!
    const result = command.finish()
    command.complete(code)
    return result
  }
  let resolve!: (dir: string) => void
  const delayed = new Promise<string>((r) => { resolve = r })
  const first = run('pwd', delayed, '11')
  const second = run('ls', delayed, '12')
  await run('pwd', '/tmp', '0')
  await run('skip-me', '/tmp', '1')
  resolve('/tmp')
  await Promise.all([first, second])
  assert.deepEqual(getRecent().map((e) => [e.text, e.code]), [['pwd', 0], ['ls', 12]])
  const active = beginCommand({ cols: 80, registerMarker: () => ({ line: 0, isDisposed: false, dispose() {} }),
    buffer: { active: { cursorX: 0, cursorY: 0, baseY: 0, getLine: () => ({ isWrapped: false, translateToString: () => 'date' }) } }
  }, () => '/tmp')!
  await active.finish()
  const pending = getRecent()
  active.complete('7')
  assert.notEqual(getRecent(), pending)
  assert.equal(getRecent()[0].code, 7)
  enableHistory(true, 0, 'date, ls')
  assert.deepEqual(getRecent().map((e) => e.text), ['pwd'])
  const late = run('pwd', Promise.resolve('/tmp'), '13')
  clearHistory()
  await late
  assert.deepEqual(getRecent(), [])
  enableHistory(false, 0, '')
})

test('工作区拒绝重复分组、损坏的配置列表和被替换为远程配置的导入记录', () => {
  const g = {id:'team',name:'work',color:'#114477',collapsed:false}
  assert.throws(() => portable({ ...workspace, groups:[g,g] }))
  // @ts-expect-error 导入的数据刻意违反结构约束，验证运行时也会拒绝。
  assert.throws(() => portable({ ...workspace, tabs:[{ ...workspace.tabs[0], profiles:{0:'bash'} }] }))
  memory.set('term-manager.autosave.v1',JSON.stringify([{...workspace,localOnly:true,
    tabs:[{ ...workspace.tabs[0],profiles:[ssh.id,'bash'] }] },workspace]))
  assert.equal(snapshots().length,1)
  assert.equal(snapshots()[0].tabs[0].profiles?.[0],'bash')
  clearSnapshots()
})

test('低内存模式保守处理缺失的 Linux 指标，并排除忙碌、受保护或只返回部分窗格的标签', () => {
  assert.equal(memoryIsLow('MemTotal: 10000 kB\nMemAvailable: 999 kB'), true)
  assert.equal(memoryIsLow('MemTotal: 10000 kB\nMemAvailable: 1000 kB'), false)
  assert.equal(memoryIsLow('MemTotal: 10000 kB'), false)
  assert.equal(memoryIsLow('MemAvailable: 0 kB'), false)
  const ids = ['active', 'recent', 'idle', 'protected', 'split', 'busy', 'pinned', 'group']
  const tabs = ids.map(id => ({ id, title: id, profileId: 'bash', pinned: id === 'pinned',
    groupId: id === 'group' ? 'group' : undefined }))
  const index = ids.map(id => ({ id, tabId: id, running: id === 'busy' }))
  const seen = new Map(ids.map(id => [id, id === 'recent' ? 20 : 5]))
  const sweep = () => idleCandidates(tabs, 'active', index, seen, 10,
    id => id !== 'protected', id => id === 'split' ? [id, 'other'] : [id])
  assert.deepEqual(sweep(), ['idle'])
  index.push({ id: 'other', tabId: 'split', running: false })
  assert.deepEqual(sweep(), ['idle', 'split'])
})
