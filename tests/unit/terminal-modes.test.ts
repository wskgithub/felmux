import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readModes, ALTERNATE, FOCUS, PASTE } from '../../src/main/terminal/terminalModes'

function feed(...chunks: string[]) {
  const events: [string, string | undefined][] = []
  let state: Parameters<typeof readModes>[0] = { mask: 0 }
  let editor = false
  for (const text of chunks) {
    const next = readModes(state, Buffer.from(text), (event, code) => events.push([event, code]))
    state = next
    editor ||= next.editor
  }
  return { mask: state.mask, keys: state.keys?.encode(), tail: state.tail, editor, events }
}

test('跨块的 CSI、OSC 133、BEL 和 ST 与一次性读取一致', () => {
  const wire = '\x1b[?2004;1004h\x1b[>1u\x1b]133;C\x07中文\x1b]133;D;17;extra\x1b\\'
  const expected = {
    mask: PASTE | FOCUS,
    keys: '0,1:0',
    tail: undefined,
    editor: true,
    events: [
      ['C', undefined],
      ['D', '17']
    ]
  }
  for (let i = 0; i <= wire.length; i++) assert.deepEqual(feed(wire.slice(0, i), wire.slice(i)), expected)
  assert.deepEqual(feed(...wire), expected)
})

test('备用屏保留独立键盘模式，忽略命令标记', () => {
  for (const code of [47, 1047, 1049]) {
    const alt = '\x1b[>1u\x1b[?' + code + 'h\x1b[>2u\x1b]133;C\x07'
    const result = feed(...alt)
    assert.equal(result.mask, ALTERNATE)
    assert.equal(result.keys, '0,1:0,2')
    assert.deepEqual(result.events, [])
    const restored = feed(alt, '\x1b[?' + code + 'l\x1b[=4;2u')
    assert.equal(restored.mask, 0)
    assert.equal(restored.keys, '0,5:0,2')
  }
})

test('重置同时清空两套键盘栈和持久化模式', () => {
  const result = readModes(
    { mask: 0 },
    Buffer.from('\x1b[?2004h\x1b[>3u\x1b[?1049h\x1b[>7u\x1bc'),
    assert.fail
  )
  assert.equal(result.mask, 0)
  assert.equal(result.keys, undefined)
  assert.equal(result.keysChanged, true)
})

test('损坏的长控制序列不积压，不跨窗格串联', () => {
  assert.equal(feed('\x1b]133;D;' + '2'.repeat(8192)).tail, undefined)
  assert.equal(feed('\x1b[?200').tail, '\x1b[?200')
  assert.equal(feed('4h').mask, 0)
  assert.deepEqual(feed('\x1b]133;C', 'xxx\x07').events, [])
})
