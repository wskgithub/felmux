import { test } from 'node:test'
import assert from 'node:assert/strict'
import { InputQueue } from '../../src/main/terminal/inputQueue'
import { ControlStream } from '../../src/main/terminal/controlStream'
import { insertTab, togglePinned, takeTabOut, canReorder } from '../../src/renderer/src/tabs/tabModel'
import { adjacentPane } from '../../src/renderer/src/panes/adjacentPane'

test('停泊标签返回时恢复连续分组，取消固定后可与普通标签互换', () => {
  const tab = (id: string, groupId?: string) => ({ id, groupId, title: id, profileId: 'bash' })
  const before = [{ ...tab('p'), pinned: true }, tab('a', 'g'), tab('b', 'g'), tab('z')]
  const restored = insertTab(before, tab('c', 'g'))
  assert.equal(takeTabOut(restored, 'gone'), undefined)
  assert.equal(takeTabOut(restored, 'b')?.insertAt, 3)
  const pinned = togglePinned(restored, 'b')
  assert.equal(pinned[1].groupId, undefined)
  assert.equal(pinned[1].pinned, true)
  const result = togglePinned(pinned, 'p')
  assert.deepEqual(
    result.map((t) => t.id),
    ['b', 'p', 'a', 'c', 'z']
  )
  assert.ok(canReorder(result[1], result[4]))
  assert.ok(!canReorder(result[1], result[2]))
  assert.ok(!canReorder(result[1], result[0]))
  assert.equal(before[2].groupId, 'g')
  assert.equal(togglePinned(before, 'gone'), before)
})

test('相邻窗格选择按正交方向重叠和最近边缘判断', () => {
  const p = (x: number, y: number) => ({ x, y, cols: 10, rows: 5, id: x + '-' + y })
  const cur = p(10, 0),
    panes = [cur, p(30, 0), p(20, 5), p(20, 0), p(0, 0)]
  assert.equal(adjacentPane(panes, cur, 'right')?.id, '20-0')
  assert.equal(adjacentPane(panes, cur, 'left')?.id, '0-0')
  assert.equal(adjacentPane(panes, cur, 'down'), undefined)
})

test('重连清除粘贴和按键，旧微任务不会冲刷同名新窗格', async () => {
  const sent: string[] = []
  let available = true
  const q = new InputQueue(
    () => (available ? '%5' : undefined),
    (s) => sent.push(s)
  )
  q.write('one', 'old')
  q.write('two', 'z'.repeat(512))
  q.clear()
  q.write('one', 'a'.repeat(128))
  await Promise.resolve()
  assert.equal(q.pendingPastes, 1)
  available = false
  q.flush('one')
  assert.deepEqual(sent, [])
  assert.equal(q.pendingPastes, 0)
})

test('同一次读取的回执不可被解析成输出，断线时丢弃不完整帧', () => {
  let inside = false
  const events: string[] = []
  const stream = new ControlStream(
    null,
    () => inside,
    (line) => {
      events.push(line)
      if (line === 'begin') inside = true
      if (line === 'end') inside = false
    },
    (pane, bytes) => events.push(pane + ':' + bytes.toString())
  )
  stream.accept(Buffer.from('%output %1 discarded'))
  stream.reset()
  stream.accept(Buffer.from('begin\n%output %1 reply\nend\n%output %1 a\n%output %1 b\n%output %2 c\n'))
  assert.deepEqual(events, ['begin', '%output %1 reply', 'end', '%1:ab', '%2:c'])
})
