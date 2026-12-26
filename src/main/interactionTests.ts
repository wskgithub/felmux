import { app, clipboard, type BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import type { EventEmitter } from 'node:events'
import type { TmuxBackend } from './tmux'
import type { SettingsStore } from './settings'

interface InteractionTest {
  backend: TmuxBackend
  hub: EventEmitter
  settingsStore: SettingsStore
  inputCount(): number
  waitUntil(test: () => boolean | Promise<boolean>, ms: number, step?: number): Promise<boolean>
  typeChars(win: BrowserWindow, text: string): Promise<void>
  pressKey(win: BrowserWindow, key: string, modifiers?: ('ctrl' | 'shift' | 'alt')[]): Promise<void>
  delay(ms: number): Promise<void>
  argvHas(flag: string): boolean
}

// 直接从 raw PTY 读取 od 输出，避免 Bash 的行编辑和 CR/LF 转换掩盖输入错误。
export async function runCliSequence(win: BrowserWindow, ctx: InteractionTest): Promise<void> {
  const { backend, hub, waitUntil, typeChars, delay, argvHas } = ctx
  const js = <T,>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const results: string[] = []
  const check = (name: string, ok: boolean, detail = '') => {
    results.push(ok ? name : 'FAIL:' + name)
    console.log('E2E_CLI', name, ok ? 'ok' : 'FAIL ' + detail)
  }
  await js('window.__e2eStart(1)')
  await waitUntil(() => js<boolean>('window.__e2e.done && window.__e2e.created === 1'), 10000)
  const id = await js<string>('window.__e2eIds()[1]')
  const has = (s: string) => js<boolean>(`window.__e2ePaneHas(1, ${JSON.stringify(s)})`)
  backend.write(id, 'echo COLORS_$(tput colors)_${COLORTERM}\r')
  check('colors', await waitUntil(() => has('COLORS_256_truecolor'), 2000, 50))

  let output = ''
  const collect = (pane: string, data: string) => { if (pane === id) output += data }
  hub.on('term:data', collect)
  const before = ctx.inputCount()
  backend.write(id, [
    'stty raw -echo',
    "printf '\\033[?1000h\\033[H\\033[6n\\033[5n\\033[cREADY_%d\\r\\n' 42",
    'exec stdbuf -o0 od -An -tx1 -w1 -v\r'
  ].join('; '))
  check('raw-ready', await waitUntil(() => has('READY_42'), 3000, 50))
  // 每轮用 z 作为结束标记，避免将没有输入误判为成功。
  const received = () => {
    const hex = [...output.matchAll(/^ ([\da-f]{2})$/gm)].map((m) => m[1]).join('')
    return Buffer.from(hex, 'hex').toString('latin1')
  }
  const readBytes = async () => {
    await typeChars(win, 'z')
    await waitUntil(() => output.includes(' 7a\n'), 2000, 30)
    const bytes = received()
    output = ''
    return bytes
  }
  const reports = await readBytes()
  check('single-device-replies', reports === '\x1b[1;1R\x1b[0n\x1b[?1;2cz'
    && ctx.inputCount() === before + 1, JSON.stringify(reports))

  const dbg = win.webContents.debugger
  dbg.attach('1.3')
  try {
    const key = async (key: string, code: string, vk: number, modifiers: number) => {
      for (const type of ['rawKeyDown', 'keyUp']) {
        await dbg.sendCommand('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers })
      }
    }
    await key('b', 'KeyB', 66, 1)
    await key('f', 'KeyF', 70, 1)
    await key('ArrowLeft', 'ArrowLeft', 37, 2)
    await key('ArrowRight', 'ArrowRight', 39, 1)
    await key('/', 'Slash', 191, 2)
    await key('?', 'Slash', 191, 10)
    await key('^', 'Digit6', 54, 10)
    await key('2', 'Digit2', 50, 2)
    await key('j', 'KeyJ', 74, 2)
    await key('Enter', 'Enter', 13, 0)
    const keys = await readBytes()
    const expected = '\x1bb\x1bf\x1b[1;5D\x1b[1;3C\x1f\x7f\x1e\x00\n\rz'
    check('readline-keys', keys === expected, JSON.stringify(keys))

    // Linux PRIMARY 和 CLIPBOARD 独立。仅在隔离桌面运行此套件。
    await clipboard.writeText('CLIP')
    await clipboard.selection.writeText('PRIMARY')
    await key('Insert', 'Insert', 45, 8)
    await waitUntil(() => received().endsWith('PRIMARY'), 1500, 30)
    await key('V', 'KeyV', 86, 10)
    await waitUntil(() => received().endsWith('CLIP'), 1500, 30)
    check('paste-sources', await readBytes() === 'PRIMARYCLIPz')
  } finally {
    dbg.detach()
  }

  await js('window.__e2eSettings(true)')
  await js("document.querySelector('[data-key=nav-terminal]').click()")
  await waitUntil(() => js<boolean>("!!document.querySelector('[data-setting=shiftEnterCsi]')"), 1200, 40)
  await js("document.querySelector('[data-setting=shiftEnterCsi]').click()")
  await js("window.__e2eSettings(false)")
  await delay(200)
  await ctx.pressKey(win, 'Enter', ['shift'])
  check('shift-enter-csi-u', await readBytes() === '\x1b[13;2uz')

  // 第 100 列的传统鼠标坐标为单字节 0x84，错误的 UTF-8 转码会多出 0xc2。
  const point = await js<{ x: number; y: number }>(`(() => {
    const {x, y, width, height} = [...document.querySelectorAll('.xterm-screen')].find(e => e.offsetWidth).getBoundingClientRect()
    const {cols, rows} = window.__e2eSplitState().panes[0]
    return {x: Math.round(x + 99.5 * width / cols), y: Math.round(y + 2.5 * height / rows)}
  })()`)
  const click = (button: 'left' | 'middle' | 'right', shift = false) => {
    for (const type of ['mouseDown', 'mouseUp'] as const) {
      win.webContents.sendInputEvent({ type, ...point, button, clickCount: 1, modifiers: shift ? ['shift'] : [] })
    }
  }
  const report = (button: number) => '\x1b[M' + String.fromCharCode(32 + button, 32 + 100, 32 + 3)
  const clickReports = (button: number) => report(button) + report(3) + 'z'
  click('left')
  check('binary-mouse', await readBytes() === clickReports(0))
  const menu = () => js<boolean>(`!!document.querySelector('[data-key="term-split-h"]')`)
  click('middle')
  await delay(100)
  check('tui-middle-no-paste', await readBytes() === clickReports(1))
  click('right')
  await delay(100)
  check('tui-right-no-menu', !(await menu()) && await readBytes() === clickReports(2))
  click('right', true)
  check('shift-local-mouse', await waitUntil(menu, 1000, 50))
  hub.off('term:data', collect)
  const ok = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_CLI_RESULT ' + JSON.stringify({ ok, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(ok ? 0 : 1)
  }
}

// 经真实快捷键和 tmux 控制客户端验证高风险的会话操作。
export async function runWorkflow(win: BrowserWindow, ctx: InteractionTest) {
  const { backend, hub, settingsStore, waitUntil, delay, pressKey } = ctx
  const js = <T,>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const key = (k: string) => pressKey(win, k, ['ctrl', 'shift'])
  const checks: string[] = []
  function check(name: string, ok: boolean) {
    if (!ok) throw new Error('workflow: ' + name)
    console.log('E2E_WORKFLOW', name, 'ok')
    checks.push(name)
  }
  const until = (expr: string) => waitUntil(() => js<boolean>(expr), 4000, 50)
  const dialog = (type: string) => until(`window.__e2eDialog() === '${type}'`)
  const cancel = async () => {
    await js("window.__e2eDialogClick('cancel')")
    await delay(150)
    await js("document.querySelector('.pane-box.active textarea')?.focus()")
  }
  settingsStore.set({ shellIntegration: true })
  await js('window.__e2eStart(1)')
  check('boot', await until('window.__e2e.done && window.__e2e.created === 1'))
  const id = await js<string>('window.__e2eIds()[1]')
  backend.write(id, "printf 'WORKFLOW_%s\\n' START; false\r")
  check('osc133-failure', await until("!!document.querySelector('.task-status[data-failed]')"))
  backend.write(id, "printf '中文 🚀 é \\ue0b0\\n'\r")
  check('unicode', await until("window.__e2ePaneHas(1, '中文 🚀 é')"))
  check('osc133-success', await until("document.querySelector('.tab.active')?.textContent.includes('✓')"))
  const index = await backend.paneIndex()
  backend.write(id, "printf '\\033[2J\\033[H中🚀é\\ue0b0\\r\\nalpha beta\\r\\ngamma test\\r\\n'\r")
  check('character-cell-widths', await until(`window.__e2eWidths('${id}').slice(0,6).join() === '2,0,2,0,1,1'`))
  const point = await js<{ x: number; y: number; cw: number; ch: number }>(`(() => {
    const { x, y, width, height } = [...document.querySelectorAll('.xterm-screen')].find((s) => s.offsetWidth).getBoundingClientRect()
    const {cols, rows} = window.__e2eSplitState().panes[0]
    return { x, y, cw: width / cols, ch: height / rows }
  })()`)
  const mouse = (type: 'mouseDown' | 'mouseMove' | 'mouseUp', col: number, row: number, count: number, alt = false) =>
    win.webContents.sendInputEvent({ type, x: Math.round(point.x + point.cw * col),
      y: Math.round(point.y + point.ch * (row + 0.5)), clickCount: count, button: 'left', modifiers: alt ? ['alt'] : [] })
  const selected = (value: string) => until(`window.__e2eSelection('${id}').trim() === ${JSON.stringify(value)}`)
  mouse('mouseDown', 2, 1, 2)
  mouse('mouseUp', 2, 1, 2)
  check('double-click-word', await selected('alpha'))
  mouse('mouseDown', 2, 1, 3)
  mouse('mouseUp', 2, 1, 3)
  check('triple-click-line', await selected('alpha beta'))
  mouse('mouseDown', 0.2, 1, 1, true)
  mouse('mouseMove', 5, 2, 1, true)
  mouse('mouseUp', 5, 2, 1, true)
  check('alt-column', await selected('alpha\ngamma'))
  check('pane-index', index.some((p) => p.id === id && !!p.cwd && p.command === 'bash'))
  await clipboard.writeText('echo unsafe1\necho unsafe2\n')
  const count = ctx.inputCount()
  await key('V')
  check('paste-preview', await dialog('paste') && count === ctx.inputCount())
  await pressKey(win, 'Escape')
  check('paste-cancel', await dialog('') && count === ctx.inputCount())
  await key('D')
  check('split', await until('window.__e2eSplitState().panes.length === 2'))
  const sibling = (await backend.paneIndex()).find((p) => p.tabId === id && p.id !== id)!
  backend.write(sibling.id, 'cd /tmp; sleep 40\r')
  check('pane-busy', await waitUntil(() => backend.paneBusy(sibling.id), 3000, 100))
  await key('W')
  check('guard-pane', await dialog('tab'))
  await cancel()
  await key('Q')
  check('guard-quit', await dialog('quit'))
  await cancel()

  const connection: string[] = []
  hub.on('term:connection', (state) => connection.push(state))
  const { socketName, sessionName } = backend.describe()!
  execFileSync('tmux', ['-L', socketName, 'detach-client', '-s', sessionName])
  check('reconnect', await waitUntil(() => connection.join(',') === 'connecting,ready', 5500, 50))
  check('bracketed-paste-restored', await until(`window.__e2eModes('${id}').bracketedPasteMode`))
  check('no-lost-job', await backend.paneBusy(sibling.id))
  backend.write(id, "printf 'AFTER_%s\\n' REATTACH\r")
  check('repaint-live', await until("window.__e2ePaneHas(1, 'AFTER_REATTACH')"))
  await key('H')
  check('global-open', await until("!!document.querySelector('.utility-card input[type=search]')"))
  await ctx.typeChars(win, 'after_reattach')
  check('global-result', await until("document.querySelector('.utility-results')?.textContent.includes('AFTER_REATTACH')"))
  await pressKey(win, 'Enter')
  check('global-jump', await until("!document.querySelector('.utility-card')"))
  await key('O')
  check('workspace-open', await until("!!document.querySelector('.utility-card form')"))
  await ctx.typeChars(win, 'sample')
  check('workspace-name', await until("document.querySelector('.utility-card input')?.value === 'sample'"))
  await pressKey(win, 'Enter')
  check('workspace-save', await until("!!document.querySelector('[data-restore]')"))
  await js("document.querySelector('[data-restore]').click()")
  check('workspace-restore', await until("!document.querySelector('.utility-card')"))
  const all = await backend.paneIndex()
  const restored = all.filter((p) => !index.some((old) => old.tabId === p.tabId))
  check('workspace-layout-cwd', restored.length === 3 && restored.some((p) => p.cwd === '/tmp' && p.layout.includes('{')))
  await js('window.__e2eSettings(true)')
  check('settings-open', await until("!!document.querySelector('[data-key=nav-shortcuts]')"))
  await js("document.querySelector('[data-key=nav-shortcuts]').click()")
  check('shortcut-editor', await until("!!document.querySelector('.chord')"))
  await js("document.querySelector('.chord').click()")
  await key('W')
  check('shortcut-conflict', await until("!!document.querySelector('.shortcut-editor [role=alert]')"))
  await key('Y')
  check('shortcut-saved', await waitUntil(() => settingsStore.get().shortcuts.newTab === 'Ctrl+Shift+Y', 2000, 40))
  await js('window.__e2eSettings(false)')
  const n = (await backend.paneIndex()).length
  await key('Y')
  check('shortcut-dispatch', await waitUntil(async () => (await backend.paneIndex()).length === n + 1, 2000, 50))
  const diagnostics = await js<string>('window.api.diagnostics()')
  console.log('E2E_DISPLAYS', JSON.parse(diagnostics).scaleFactors)
  const start = Date.now()
  let events = 0
  const onLog = (pane: string) => { if (pane === id) events++ }
  hub.on('term:data', onLog)
  backend.write(id, "seq -f 'LOG_ROW_%06g_______________________________________________________' 1 50000; printf 'LOG_END_%d\\n' 50000\r")
  check('hidden-log-end', await waitUntil(() => js<boolean>("window.__e2ePaneHas(1, 'LOG_END_50000')"), 15000, 50))
  console.log('E2E_LOG_STREAM', JSON.stringify({ lines: 50000, ms: Date.now() - start, events }))
  hub.off('term:data', onLog)
  check('unread', await until("document.querySelectorAll('.tab')[1].textContent.includes('●')"))
  check('diagnostics', !!JSON.parse(diagnostics).build.utc && !diagnostics.includes('WORKFLOW_') && !diagnostics.includes('/tmp'))
  console.log('E2E_WORKFLOW_RESULT ' + JSON.stringify({ ok: true, checks }))
  if (ctx.argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(0)
  }
}
