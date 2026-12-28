import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Terminal } from '@xterm/xterm'
import { TerminalWrites } from '../../src/renderer/src/terminal/terminalWrites'
import { skipEmptySelectionRefresh } from '../../src/renderer/src/terminal/selectionRefresh'

function fixture() {
  const tasks: Array<() => void> = []
  const callbacks: Array<() => void> = []
  const chunks: string[] = []
  const term = {
    write(data: string, callback?: () => void) {
      chunks.push(data)
      if (callback) callbacks.push(callback)
    }
  } as Terminal
  const writes = new TerminalWrites((task) => {
    tasks.push(task)
  })
  const tick = () => {
    callbacks.shift()?.()
    tasks.shift()?.()
  }
  return { term, writes, chunks, callbacks, tasks, tick }
}

test('后台写入保留分片边界的 emoji 和控制序列，每批只在末片解析后确认', () => {
  const { term, writes, chunks, callbacks, tasks, tick } = fixture()
  const first = '中'.repeat(8191) + '🙂' + 'a'.repeat(8188) + '\x1b[32m绿色'
  const second = 'x'.repeat(18000)
  const acks: number[] = []
  writes.write(term, first, () => acks.push(1))
  writes.write(term, second, () => acks.push(2))
  assert.equal(chunks.length, 1)
  assert.equal(chunks[0].length, 8191)
  while (callbacks.length || tasks.length) {
    assert.equal(callbacks.length, 1)
    assert.equal(acks.length, chunks.join('').length <= first.length ? 0 : 1)
    tick()
  }
  assert.deepEqual(acks, [1, 2])
  assert.equal(chunks.map((s) => Buffer.from(s).toString()).join(''), first + second)
})

for (const cause of ['activate', 'reset', 'overload']) {
  test('切换、重置或过载按原序移交未解析数据 ' + cause, () => {
    const { term, writes, chunks, callbacks, tasks, tick } = fixture()
    let acks = 0
    const first = 'A'.repeat(20000)
    const second = 'B'.repeat(cause === 'overload' ? 256 * 1024 - 100 : 20000)
    writes.write(term, first, () => acks++)
    callbacks.shift()!()
    assert.equal(tasks.length, 1)
    writes.write(term, second, () => acks++)
    if (cause === 'activate') writes.flush(term)
    if (cause !== 'reset') assert.equal(chunks.join(''), first + second)
    writes.write(term, '\x1bc')
    assert.equal(acks, 0)
    while (tasks.length || callbacks.length) tick()
    assert.equal(chunks.join(''), first + second + '\x1bc')
    assert.equal(acks, 2)
  })
}

test('末片尚未解析时插入前台输出，不会提前或重复确认', () => {
  const { term, writes, chunks, tasks, tick } = fixture()
  const data = 'x'.repeat(16384)
  let parsed = 0
  writes.write(term, data, () => parsed++)
  tick()
  writes.write(term, 'foreground')
  assert.equal(chunks.join(''), data + 'foreground')
  assert.equal(parsed, 0)
  tick()
  assert.equal(parsed, 1)
  assert.equal(tasks.length, 0)
})

test('同步解析完成也必须让出事件循环，不能递归写完全部分片', () => {
  const tasks: Array<() => void> = []
  const writes = new TerminalWrites((task) => {
    tasks.push(task)
  })
  let count = 0
  let parsed = 0
  const term = {
    write(_data: string, done: () => void) {
      count++
      done()
    }
  } as unknown as Terminal
  writes.write(term, 'x'.repeat(17000), () => parsed++)
  assert.equal(count, 1)
  assert.equal(parsed, 0)
  while (tasks.length) tasks.shift()!()
  assert.equal(count, 3)
  assert.equal(parsed, 1)
})

test('注销后旧分片不会重入新队列，独立终端仍可立即回显', () => {
  const { term, writes, chunks, callbacks, tasks } = fixture()
  const other = fixture()
  writes.write(term, 'X'.repeat(20000), () => assert.fail('incomplete'))
  writes.write(other.term, '键')
  assert.deepEqual(other.chunks, ['键'])
  callbacks.shift()!()
  writes.stop(term)
  writes.write(term, 'new')
  tasks.shift()!()
  assert.deepEqual(chunks, ['X'.repeat(8192), 'new'])
})

test('只跳过连续空选区，保留滚动重绘、第一次清除和原始处理器', () => {
  const state: { start?: number[]; end?: number[] } = { start: undefined, end: undefined }
  let calls = 0
  const original = (start?: number[], end?: number[]) => {
    state.start = start
    state.end = end
    calls++
  }
  const service = { _selectionState: state, handleSelectionChanged: original }
  const restore = skipEmptySelectionRefresh({ _core: { _renderService: service } } as unknown as Terminal)
  service.handleSelectionChanged()
  assert.equal(calls, 0)
  service.handleSelectionChanged([1, 1], [3, 3])
  service.handleSelectionChanged([1, 1], [3, 3])
  service.handleSelectionChanged()
  service.handleSelectionChanged()
  assert.equal(calls, 3)
  restore()
  assert.equal(service.handleSelectionChanged, original)
  for (const unknown of [undefined, {}, { ...service, _selectionState: {} }, Object.freeze(service)]) {
    skipEmptySelectionRefresh({ _core: { _renderService: unknown } } as unknown as Terminal)()
  }
})

test('首行命令没有上一行提示符时仍保留输出标记，历史裁剪后释放', async () => {
  const { hasOutputMarker, trackOutput } = await import('../../src/renderer/src/terminal/transcript')
  const start = { isDisposed: false }
  const end = { isDisposed: false }
  const markers = [start, end]
  const term = { registerMarker: () => markers.shift(), buffer: { active: { cursorX: 0 } } } as unknown as Terminal
  assert.equal(hasOutputMarker(term), false)
  trackOutput(term, 'C')
  assert.equal(hasOutputMarker(term), true)
  trackOutput(term, 'D')
  assert.equal(hasOutputMarker(term), true)
  start.isDisposed = true
  assert.equal(hasOutputMarker(term), false)
})

test('分数缩放只释放像素舍入遗留的滚动锁，保留程序滚动和应用鼠标上报', async () => {
  const { releaseRoundedScroll } = await import('../../src/renderer/src/terminal/viewportScroll')
  const viewport = { _ignoreNextScrollEvent: true, _currentRowHeight: 26 / 1.5, _lastScrollTop: 5702.66650390625 }
  const active = { type: 'normal', viewportY: 329 }
  const modes = { mouseTrackingMode: 'none' }
  const term = { _core: { viewport }, buffer: { active }, modes } as unknown as Terminal
  const element = { scrollTop: viewport._lastScrollTop } as HTMLElement
  const check = (pending: boolean) => {
    releaseRoundedScroll(term, element)
    assert.equal(viewport._ignoreNextScrollEvent, pending)
  }
  releaseRoundedScroll({} as Terminal, element)
  element.scrollTop += 50
  check(true)
  element.scrollTop = viewport._lastScrollTop
  active.viewportY++
  check(true)
  active.viewportY--
  active.type = 'alternate'
  check(true)
  active.type = 'normal'
  modes.mouseTrackingMode = 'any'
  check(true)
  modes.mouseTrackingMode = 'none'
  check(false)
  viewport._ignoreNextScrollEvent = true
  Object.freeze(viewport)
  check(true)
})

test('软件渲染回看和切换无需重建画布，回到底部后新输出和全屏模式仍触发加速', async () => {
  const { watchGpuDemand, watchSoftwareActivity } = await import('../../src/renderer/src/terminal/gpuDemand')
  const normal = { type: 'normal', baseY: 500, viewportY: 500, cursorY: 1 }
  const events = new Map<string, () => void>()
  const on = (name: string) => (fn: () => void) => {
    events.set(name, fn)
    return { dispose: () => events.delete(name) }
  }
  const buffer = { normal, active: normal, onBufferChange: on('change') }
  const term = { buffer, onWriteParsed: on('output'), onScroll: on('scroll') } as unknown as Terminal
  let releases = 0
  let promotions = 0
  const stop = watchSoftwareActivity(term, () => releases++)
  normal.viewportY -= 2
  events.get('scroll')!()
  assert.equal(releases, 0)
  normal.viewportY--
  events.get('scroll')!()
  assert.equal(releases, 1)
  stop()
  const demand = watchGpuDemand(term, () => promotions++, true)
  normal.baseY += 100
  events.get('output')!()
  normal.viewportY = normal.baseY
  events.get('scroll')!()
  assert.equal(promotions, 0)
  normal.baseY += 10
  normal.viewportY = normal.baseY
  events.get('output')!()
  assert.equal(promotions, 1)
  demand?.()
  assert.equal(events.size, 0)
  normal.viewportY -= 100
  watchGpuDemand(term, () => promotions++, false)
  assert.equal(promotions, 2)
  const alternate = watchGpuDemand(term, () => promotions++, true)
  buffer.active = { ...normal, type: 'alternate' }
  events.get('change')!()
  assert.equal(promotions, 3)
  alternate?.()
  assert.equal(events.size, 0)
})
