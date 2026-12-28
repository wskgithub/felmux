import type { ControlStream } from '../../src/main/terminal/controlStream'
import type { InputQueue } from '../../src/main/terminal/inputQueue'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { nativeTransport, type TransportCodec } from '../../src/main/terminal/nativeTransport'
import { TmuxBackend } from '../../src/main/terminal/tmux'
import { PASTE } from '../../src/main/terminal/terminalModes'

// 仅替换与子进程交互的边界，逐字节检查协议、回放与定时器，不依赖操作系统的实际分包。
function fixture(codec?: TransportCodec | null) {
  const sent: string[] = []
  const received: string[] = []
  const backend = new TmuxBackend(
    (channel, id, data) => {
      if (channel === 'term:data') received.push(id + ':' + data)
    },
    () => 100,
    () => ({ shellIntegration: false, commandHistory: false }),
    () => false,
    codec
  )
  const driver = backend as unknown as {
    proc: object
    tabs: Map<string, unknown>
    modes: Map<string, number>
    modeTail: Map<string, string>
    pending: { inBlock: boolean; seq: string; lines: string[] }[]
    registerPane(id: string, tab: string, pane: string): void
    stream: ControlStream
    resetProtocol(): void
    emitOutput(pane: string, chunk: Buffer): void
    fire(line: string): void
    syncPanes(): Promise<void>
    send(line: string, check?: boolean, timeout?: number, end?: () => void): Promise<string[]>
    input: InputQueue
  }
  driver.proc = {}
  driver.tabs.set('a', { alive: true, window: '@1', info: { id: 'a' } })
  driver.registerPane('a', 'a', '%1')
  driver.registerPane('b', 'a', '%2')
  driver.fire = (line) => sent.push(line)
  driver.syncPanes = async () => {}
  driver.send = async (line, _check, _timeout, end) => {
    end?.()
    return line.startsWith('capture') ? ['snapshot'] : ['0 0 0 bash']
  }
  function flush(id: string) {
    driver.input.flush(id)
  }
  return { backend, driver, sent, received, flush }
}

test('标题、中文与普通转义在任意 %output 分界处均不漏字', () => {
  const input = Buffer.from('前\x1bk中文\x1b\\\x1b[31m后\x1b[0m\x1bk二\x1b\\')
  for (let i = 0; i <= input.length; i++) {
    const { driver, received } = fixture()
    driver.emitOutput('%1', input.subarray(0, i))
    driver.emitOutput('%1', input.subarray(i))
    assert.equal(
      received.map((s) => s.slice(2)).join(''),
      '前\x1b]2;中文\x1b\\\x1b[31m后\x1b[0m\x1b]2;二\x1b\\',
      'byte ' + i
    )
  }
})

test('未结束的标题不会吞掉换行后的提示符或下一段 CSI', () => {
  const { driver, received } = fixture()
  driver.emitOutput('%1', Buffer.from('\x1bkbroken\r\nnext\x1bkbad\x1b[32mprompt'))
  assert.ok(received.join('').includes('\r\nnext'))
  assert.ok(received.join('').endsWith('\x1b[32mprompt'))
})

test('逐字节输入和同批多帧均保持窗格顺序、八进制转义与 UTF-8', () => {
  const frame = '%output %1 \\344\\270\n%output %2 other\\015\\012\n%output %1 \\255文\\134\n'
  for (const size of [1, 7, frame.length * 2]) {
    const { driver, received } = fixture()
    const wire = Buffer.from(frame)
    for (let i = 0; i < wire.length; i += size) driver.stream.accept(wire.subarray(i, i + size))
    assert.deepEqual(received, ['b:other\r\n', 'a:中文\\'])
  }
})

for (const transition of ['sleep', 'park', 'restart']) {
  test(transition + ' 恢复时不拼接旧屏残留的 UTF-8 与标题', async () => {
    const { driver, backend, received } = fixture()
    driver.emitOutput('%1', Buffer.from([0xe4]))
    driver.emitOutput('%2', Buffer.from('\x1bkold'))
    if (transition === 'sleep') {
      backend.snooze('a')
      backend.snooze('b')
    } else if (transition === 'restart') backend.restartView()
    else assert.ok(backend.park('a', { renamed: false }))
    driver.emitOutput('%1', Buffer.from([0xb8, 0xad]))
    driver.emitOutput('%2', Buffer.from('\x1b\\'))
    if (transition === 'park') await backend.unpark('a')
    await backend.takeReplay('a')
    await backend.takeReplay('b')
    driver.emitOutput('%1', Buffer.from('first'))
    driver.emitOutput('%2', Buffer.from('second'))
    assert.deepEqual(
      received.filter((s) => s.length > 2),
      ['a:first', 'b:second']
    )
  })
}

test('只读及停泊会撤销待发送输入，且不误删其他分屏的输入', async () => {
  const { backend, sent, flush } = fixture()
  backend.write('a', 'old')
  backend.write('b', 'x')
  await backend.protectPane('a', true)
  assert.deepEqual(sent, ['send-keys -t %2 -H 78'])
  await backend.protectPane('a', false)
  backend.write('a', 'z')
  flush('a')
  flush('b')
  backend.write('b', 'old')
  backend.park('a', { renamed: false })
  await backend.unpark('a')
  flush('b')
  assert.deepEqual(sent, ['send-keys -t %2 -H 78', 'send-keys -t %1 -H 7a'])
})

test('普通键在本轮末合并发送，各分屏字节顺序不变且无需定时器', async () => {
  const { backend, driver, sent } = fixture()
  backend.write('a', '\x1b')
  backend.write('b', 'x')
  backend.write('a', Uint8Array.of(91, 65, 13, 10, 255))
  assert.equal(sent.length, 0)
  assert.equal(driver.input.pendingPastes, 0)
  await Promise.resolve()
  assert.deepEqual(sent, ['send-keys -t %1 -H 1b 5b 41 0d 0a ff', 'send-keys -t %2 -H 78'])
})

test('撤销按键后同一窗格的粘贴不会被旧回调抢发', async () => {
  const { backend, driver, sent, flush } = fixture()
  backend.write('a', 'cancelled')
  const locked = backend.protectPane('a', true)
  const unlocked = backend.protectPane('a', false)
  backend.write('a', 'x'.repeat(128))
  await Promise.all([locked, unlocked])
  assert.equal(sent.length, 0)
  assert.equal(driver.input.pendingPastes, 1)
  flush('a')
  assert.deepEqual(sent, ['send-keys -t %1 -l -- "' + '\\170'.repeat(128) + '"'])
})

test('等待 shell 状态时进入只读或后台会取消插入', async () => {
  for (const park of [false, true]) {
    const { backend, driver } = fixture()
    driver.modes.set('a', PASTE)
    assert.ok(await backend.canInsert('a'))
    const checking = backend.canInsert('a')
    if (park) backend.park('a', { renamed: false })
    else await backend.protectPane('a', true)
    assert.equal(await checking, false)
  }
})

test('暂存窗格到达上限时，已有窗格的追加输出不得淘汰其他窗格', () => {
  const { driver, received } = fixture()
  for (let i = 10; i < 42; i++) driver.emitOutput('%' + i, Buffer.from('hello'))
  driver.emitOutput('%41', Buffer.from('again'))
  driver.registerPane('first', 'a', '%10')
  driver.registerPane('last', 'a', '%41')
  assert.deepEqual(received, ['first:hello', 'last:hello', 'last:again'])
})

test('断线清除未完成的帧，重连的第一帧从头解析', () => {
  const { driver, received } = fixture()
  driver.stream.accept(Buffer.from('%output %1 abandoned'))
  driver.resetProtocol()
  driver.stream.accept(Buffer.from('%output %2 recovered\n'))
  assert.deepEqual(received, ['b:recovered'])
})

test('多窗格交替输出，混合 UTF-8、八进制、标题和控制帧按不同宽度拆包', () => {
  const frame = Buffer.from(
    '%output %1 \\033\n%output %2 \\360\\237\n%output %1 k甲\\033\\134\n%output %2 \\231\\202\n%noop\n%output %1 行\\015\\012\n'
  )
  const bytes = Buffer.concat(Array(25).fill(frame))
  for (let width = 1; width <= 64; width++) {
    const { driver, received } = fixture()
    const data = Buffer.from(bytes)
    for (let i = 0; i < data.length; i += width) driver.stream.accept(data.subarray(i, i + width))
    assert.equal(received.join(''), 'a:\x1b]2;甲\x1b\\b:🙂a:行\r\n'.repeat(25), 'width ' + width)
  }
})

test('跨块粘贴按字节保留 NUL、CR/LF、高位坐标与非 ASCII 字符', () => {
  const { backend, sent, flush } = fixture()
  const bytes = Uint8Array.from({ length: 4097 }, (_, i) => i % 256)
  backend.write('a', bytes)
  backend.write('a', '文🙂\r\n')
  flush('a')
  assert.equal(sent.length, 3)
  const expected = Buffer.concat([bytes, Buffer.from('文🙂\r\n')])
  for (const [i, line] of sent.entries()) {
    assert.equal(
      line,
      'send-keys -t %1 -H ' +
        expected
          .subarray(i * 2048, (i + 1) * 2048)
          .toString('hex')
          .match(/../g)!
          .join(' ')
    )
  }
})

test('大段输入只使用固定宽度的八进制转义，不把内容交给 tmux 解析', () => {
  const { backend, sent, flush } = fixture()
  const bytes = Buffer.from(Uint8Array.from({ length: 4096 }, (_, i) => (i % 255) + 1))
  backend.write('a', bytes)
  flush('a')
  assert.equal(sent.length, 2)
  for (const [i, line] of sent.entries()) {
    assert.match(line, /^send-keys -t %1 -l -- "(?:\\[0-3][0-7]{2}){2048}"$/)
    const data = Buffer.from([...line.matchAll(/\\([0-3][0-7]{2})/g)].map((m) => parseInt(m[1], 8)))
    assert.deepEqual(data, bytes.subarray(i * 2048, (i + 1) * 2048))
  }
})

// 只测主进程协议处理和写入前的编码。保留字节数断言，不把机器速度当作 CI 门槛。
if (process.env.TM_BENCH_TRANSPORT === '1') {
  test('tmux 控制帧与输入编码基准', () => {
    function measure(name: string, run: () => void) {
      const samples: number[] = []
      for (let i = 0; i < 14; i++) {
        const start = performance.now()
        run()
        if (i >= 3) samples.push(performance.now() - start)
      }
      console.log('BENCH_TRANSPORT', name, 'median', samples.sort((a, b) => a - b)[5].toFixed(3), 'ms')
    }
    const { driver, backend, flush, received } = fixture()
    for (const [size, width] of [
      [1048576, 4096],
      [1048576, 65536],
      [8192, 1024]
    ]) {
      const frame = Buffer.from('%output %1 ' + 'x'.repeat(size) + '\n')
      measure('frame-' + size + '-chunk-' + width, () => {
        received.length = 0
        for (let i = 0; i < frame.length; i += width) driver.stream.accept(frame.subarray(i, i + width))
        assert.equal(received.length, 1)
        assert.equal(received[0].length, size + 2)
      })
    }
    let sent = 0
    driver.fire = (line) => {
      sent += Buffer.from(line + '\n').length
    }
    const input = Buffer.from('abc中\r\n'.repeat(65536))
    measure('paste-' + input.length, () => {
      sent = 0
      backend.write('a', input)
      flush('a')
      const chunks = Math.ceil(input.length / 2048)
      assert.ok(
        sent === input.length * 4 + chunks * 'send-keys -t %1 -l -- ""\n'.length ||
          sent === input.length * 3 + chunks * 'send-keys -t %1 -H\n'.length
      )
    })
  })
}

if (process.env.TM_BENCH_TRANSPORT === '1') {
  test('混合终端负载经过实际分帧、转义、模式跟踪和文本分发', () => {
    const { driver, received } = fixture()
    // Real control-mode framing with SGR, OSC, split UTF-8, interleaved panes and cursor movement.
    for (const [name, data] of [
      ['ansi', '%output %1 ' + '\\033[38;5;33m日志🙂 \\033[0m progress\\015\\012'.repeat(64) + '\n'],
      [
        'panes',
        '%output %1 \\033[?25l\\033[2K\\015任务\\033[?25h\n%output %2 \\033]133;C\\007\\033[31mOK\\033[0m\\015\\012\n'
      ],
      ['plain', '%output %2 ' + 'A'.repeat(2048) + '\\015\\012\n']
    ]) {
      const wire = Buffer.from(data.repeat(Math.ceil(1048576 / Buffer.byteLength(data))))
      const samples: number[] = []
      for (let n = 0; n < 16; n++) {
        received.length = 0
        const bytes = Buffer.from(wire)
        const start = performance.now()
        for (let i = 0; i < bytes.length; i += 32768) driver.stream.accept(bytes.subarray(i, i + 32768))
        if (n >= 5) samples.push(performance.now() - start)
        assert.ok(received.length > 0 && !received.join('').includes('\ufffd'))
      }
      console.log('BENCH_TRANSPORT', name, 'median', samples.sort((a, b) => a - b)[5].toFixed(3), 'ms')
    }
  })
}

if (nativeTransport) {
  test('原生与 TypeScript 通路对分片、控制回执、窗格切换和键盘状态逐批一致', () => {
    const reference = fixture(null)
    const actual = fixture(nativeTransport)
    const inputs = [
      '\\033[?25l text \\033[?25h',
      '\\033[?2004h',
      '\\033[?1004l',
      '\\033[?1049h',
      '\\033[>1u',
      '\\033[?1049l',
      '\\033c',
      '\\033[?20',
      '04l',
      '\\033',
      '\\033[32m中文🙂\\033[0m',
      '\\033k新标题\\033\\134',
      '\\377\\000\\015\\012',
      '\\9\\1\\',
      '\\033]133;D;17\\007',
      'a'.repeat(300),
      '\\344\\270',
      '\\255'
    ]
    let seed = 12345
    const next = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0)
    for (let n = 0; n < 1000; n++) {
      const input = Buffer.from(
        Array.from({ length: n % 10 === 0 ? 300 : 30 }, (_, i) =>
          i % 71 === 70
            ? '%noop\n'
            : '%output %' + (1 + ((next() >>> 16) % 2)) + ' ' + inputs[next() % inputs.length] + '\n'
        ).join('')
      )
      const width = 1 + (next() % 8192)
      for (let at = 0; at < input.length; at += width) {
        const wire = input.subarray(at, at + width)
        for (const { driver } of [actual, reference]) driver.stream.accept(Buffer.from(wire))
      }
      assert.deepEqual(actual.received.splice(0), reference.received.splice(0))
      assert.deepEqual(actual.sent.splice(0), reference.sent.splice(0))
      assert.deepEqual(actual.driver.modes, reference.driver.modes)
      assert.deepEqual(actual.driver.modeTail, reference.driver.modeTail)
    }
    assert.ok(actual.backend.nativeBytes > 1000000)
    const reply = '%output %1 ' + 'x'.repeat(1024)
    const block = { inBlock: false, seq: '', lines: [] }
    actual.driver.pending.push(block)
    actual.driver.stream.accept(Buffer.from('%begin 1 1 1\n' + reply + '\n'))
    assert.deepEqual(block.lines, [reply])
    assert.deepEqual(actual.received, [])
  })
}
