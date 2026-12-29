import { singleDeviceReplies } from './suites/deviceReplies'
import { app, clipboard, dialog, type BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { EventEmitter } from 'node:events'
import type { TmuxBackend } from '../../src/main/terminal/tmux'
import type { SettingsStore } from '../../src/main/settings/settings'

export interface InteractionTest {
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
  backend.write(id, "printf '\\033'; sleep .12; printf 'kCHUNK_%s\\033' TITLE; sleep .12; printf '\\\\AFTER_%s\\r\\n' TITLE\r")
  check('fragmented-title', await waitUntil(() => has('AFTER_TITLE'), 3000, 50) && !(await has('CHUNK_TITLE')))

  // 真实 tmux 接收完整粘贴，混合跨分块的 UTF-8、控制字符和命令行特殊字符。
  const paste = Buffer.alloc(512 * 1024).fill('-l -- ; "$HOME" \\ \r\n\t\x1b[200~中文👩‍💻\x1b[201~')
  const binary = Buffer.from(Uint8Array.from({ length: 4097 }, (_, i) => i % 256))
  const expected = Buffer.concat([paste, binary])
  backend.write(id, "stty raw -echo; printf 'BULK_%d' 42; head -c " + expected.length +
    " > \"$HOME/bulk-input\"; stty sane; printf 'DONE_%d\\n' 42\r")
  if (!await waitUntil(() => has('BULK_42'), 3000, 50)) throw Error('bulk PTY not ready')
  const started = Date.now()
  backend.write(id, expected)
  if (!await waitUntil(() => has('DONE_42'), 15000, 30)) throw Error('bulk PTY timeout')
  check('bulk-input', expected.equals(readFileSync(join(app.getPath('home'), 'bulk-input'))))
  console.log('E2E_BULK', JSON.stringify({ bytes: expected.length, ms: Date.now() - started }))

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
  const inputs = ctx.inputCount() - before
  check('single-device-replies', singleDeviceReplies(reports, inputs), JSON.stringify({ reports, inputs }))

  // 同一轮事件内锁定再解锁，绝不能在 5 ms 后把排队内容送给 PTY。
  backend.write(id, 'old')
  await backend.protectPane(id, true)
  backend.write(id, 'blocked')
  check('readonly-visible', await waitUntil(() => js<boolean>("!!document.querySelector('.pane-caption')"), 1500, 30))
  await backend.protectPane(id, false)
  check('readonly-cleared', await waitUntil(() => js<boolean>("!document.querySelector('.pane-caption')"), 1500, 30))
  const unlocked = await readBytes()
  check('readonly-cancels-input', unlocked === 'z', JSON.stringify(unlocked))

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
  check('settings-open', await waitUntil(() => js<boolean>("!!document.querySelector('[data-key=nav-terminal]')"), 1500, 40))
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

// 只操作 prepareTests 创建的 HOME 和独立 tmux socket。
export async function runResilience(win: BrowserWindow, ctx: InteractionTest) {
  const { backend, hub, settingsStore, waitUntil, pressKey, delay } = ctx
  const js = <T,>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const key = (k: string) => pressKey(win, k, ['ctrl', 'shift'])
  const until = (expr: string) => waitUntil(() => js<boolean>(expr), 5000, 50)
  const check = (name: string, ok: boolean) => {
    if (!ok) throw Error('resilience: ' + name)
    console.log('E2E_RESILIENCE', name, 'ok')
  }
  const enterValue = async (selector: string, value: string) => {
    await js("(() => { const el = document.querySelector(" + JSON.stringify(selector) +
      "); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, " +
      JSON.stringify(value) + "); el.dispatchEvent(new Event('input', {bubbles:true})) })()")
    await delay(80)
  }
  const click = (selector: string) => js("document.querySelector(" + JSON.stringify(selector) + ").click()")
  settingsStore.set({ shellIntegration: true })
  await js('window.__e2eStart(1)')
  check('boot', await until('window.__e2e.done && window.__e2e.created === 1'))
  const [first, second] = await js<string[]>('window.__e2eTabIds()')
  const { socketName, sessionName } = backend.describe()!
  const tmux = (...args: string[]) =>
    execFileSync('tmux', ['-L', socketName, ...args], { encoding: 'utf8' }).trim()
  const format = ['list-panes', '-s', '-F', '#{pane_pid} #{pane_current_command}']
  backend.write(first, 'sleep 60\r')
  check('job-start', await waitUntil(() => tmux(...format).includes('sleep'), 3000, 80))
  const before = tmux(...format)
  const bin = join(app.getPath('home'), 'bin')
  mkdirSync(bin)
  // 只拒绝控制客户端的 attach，list-sessions 等照常连接真实服务器。
  writeFileSync(join(bin, 'tmux'), '#!/bin/sh\ncase " $* " in *" attach-session "*) exit 1;; esac\nPATH="$REAL_PATH" exec tmux "$@"\n', { mode: 0o700 })
  const original = process.env.PATH!
  try {
    process.env.REAL_PATH = original
    process.env.PATH = bin + ':' + original
    tmux('detach-client', '-s', sessionName)
    check('retry-exhausted', await until("!!document.querySelector('.connection-notice button')"))
    backend.write(second, "echo DISCONNECTED_INPUT\r")
    await key('T')
    await key('W')
    await delay(150)
    check('retain-tabs', await js<boolean>("window.__e2eTabIds().length===2 && !document.body.textContent.includes('会话已退出')"))
    check('block-overwrite', !backend.describe() && backend.windowIds().size === 2 &&
      await backend.create({ id: 'bash', name: 'bash', command: 'bash' }).then(() => false, () => true))
  } finally {
    process.env.PATH = original
    delete process.env.REAL_PATH
  }
  tmux('new-window', '-d', '-n', 'unrecorded', '-t', sessionName, 'sleep 60')
  await click('.connection-notice button')
  check('manual-retry', await until("!document.querySelector('.connection-notice')") &&
    backend.describe()?.socketName === socketName &&
    before.split('\n').every((row) => tmux(...format).split('\n').includes(row)))
  const found = await backend.listBackground()
  check('recover-unrecorded', found.length === 1 && found[0].title === 'unrecorded')
  backend.killParked(found[0].id)
  backend.write(second, "printf 'CHECK_%s\\n' LIVE\r")
  check('no-stale-input', await until("window.__e2ePaneHas(1,'CHECK_LIVE')") &&
    !(await js<boolean>("window.__e2ePaneHas(1,'DISCONNECTED_INPUT')")))
  backend.write(first, '\x03')

  const count = ctx.inputCount()
  await clipboard.writeText('x'.repeat(8192) + '\nTAIL_VISIBLE\n')
  await key('V')
  check('paste-complete-preview', await until("document.querySelector('.paste-preview')?.textContent.endsWith('TAIL_VISIBLE\\n') && !!document.querySelector('[data-dialog=paste] strong')"))
  await pressKey(win, 'Escape')
  check('paste-no-write', await until("window.__e2eDialog() === ''") && ctx.inputCount() === count)

  const [noisy, quiet] = await backend.paneIndex()
  backend.write(noisy.id, "printf 'LOUD TAG_%03d\\n' {1..210}\r")
  backend.write(quiet.id, "printf 'QUIET TAG_%s\\n' RARE\r")
  check('logs', await until("[0,1].some(i=>window.__e2ePaneHas(i,'LOUD TAG_210')) && [0,1].some(i=>window.__e2ePaneHas(i,'QUIET TAG_RARE'))"))
  // 空格恰好在右边界。拆开生成关键字，防止命中命令本身。
  backend.write(quiet.id, "printf '%*sWrap%s Right\\n' $(( $(tput cols) - 9 )) '' Left\r")
  check('wrapped-output', await until("[0,1].some(i=>window.__e2ePaneHas(i,'WrapLeft'))"))
  const input = '.utility-card [type=search]'
  await key('H')
  check('global-open', await until("!!document.querySelector('.utility-card input[type=search]')"))
  await enterValue(input, 'WrapLeft Right')
  check('wrapped-space', await until("document.querySelector('.utility-results').textContent.includes('WrapLeft Right')"))
  await enterValue(input, 'WrapLeftRight')
  check('wrapped-no-false-hit', await until("document.querySelector('.utility-card small').textContent.includes('没有找到')"))
  await enterValue(input, 'tag')
  check('per-pane-results', await until("document.querySelectorAll('.search-group').length===2 && document.querySelector('.utility-results').textContent.includes('QUIET TAG_RARE')"))
  await click('.show-more')
  check('more', await until("document.querySelectorAll('.search-group code').length>50"))
  await click('.utility-row label:nth-of-type(2) input')
  check('whole-word', await until("document.querySelector('.utility-card small').textContent.includes('没有找到')"))
  await click('.utility-row label:nth-of-type(2) input')
  check('literal-restored', await until("document.querySelectorAll('.search-group').length===2"))
  await click('.utility-row label:first-of-type input')
  check('case-sensitive', await until("document.querySelector('.utility-card small').textContent.includes('没有找到')"))
  await enterValue(input, 'TAG_2[01]0')
  await click('.utility-row label:last-of-type input')
  check('regex', await until("document.querySelector('.utility-results').textContent.includes('LOUD TAG_210')"))
  await enterValue(input, '[')
  check('invalid-pattern', await until("document.querySelector('.utility-card small').textContent.includes('正则表达式无效')"))
  await pressKey(win, 'Escape')
  await delay(150)

  const project = join(app.getPath('home'), 'project')
  const moved = project + '-moved'
  mkdirSync(project)
  backend.write(second, 'cd "$HOME/project"\r')
  check('change-dir', await waitUntil(async () => (await backend.paneCwdOf(second)) === project, 2000, 50))
  await key('O')
  check('workspace-open', await until("!!document.querySelector('.utility-card form')"))
  await enterValue('[aria-label=工作区名称]', 'layout')
  await enterValue('[aria-label=启动命令]', 'echo SHOULD_NOT_RUN')
  await click('.utility-card form button')
  check('workspace-save', await until("!!document.querySelector('[data-restore]')"))
  renameSync(project, moved)
  await click('.utility-card input[type=checkbox]')
  await click('[data-restore]')
  check('missing-dir-blocks-all', await until("!!document.querySelector('.workspace-repair input')") && backend.windowIds().size === 2)
  await enterValue('.workspace-repair input', moved)
  await click('[data-restore]')
  check('repair-cwd', await until("!document.querySelector('.utility-card')") &&
    (await backend.paneIndex()).filter((p) => p.cwd === moved).length === 2 &&
    await js<boolean>("!window.__e2ePaneHas(2,'SHOULD_NOT_RUN')"))
  // 已保存的两个标签属于同一组。模拟缺失目录，分两次恢复。
  await js(`(() => {
    const key = 'term-manager.workspaces.v1'
    const entries = JSON.parse(localStorage.getItem(key))
    entries[0].groups = [{id:'shared',name:'Retry group',color:'#89b4fa',collapsed:false}]
    for (const saved of entries[0].tabs) saved.tab.groupId = 'shared'
    localStorage.setItem(key,JSON.stringify(entries))
  })()`)
  await key('O')
  check('template-intact', await until("!!document.querySelector('.utility-results button')"))
  await click('.utility-results button')
  await click('[data-restore]')
  check('skip-available', await until("!!document.querySelector('[data-skip]')"))
  await click('[data-skip]')
  check('skip-affected', await until("!!document.querySelector('.utility-card [role=status]')") && backend.windowIds().size === 5)
  check('summary-focused', await until("!!document.activeElement.closest('.utility-card')"))
  await click('[data-retry]')
  check('retry-prompt', await until("document.querySelector('[data-restore]')?.textContent.includes('重试')"))
  await click('[data-restore]')
  check('retry-missing', await until("!!document.querySelector('.workspace-repair input')"))
  await enterValue('.workspace-repair input', moved)
  await click('[data-restore]')
  check('retry-only-one', await until("!!document.querySelector('.utility-card [role=status]')") && backend.windowIds().size === 6)
  check('retry-keeps-group', await until("document.querySelectorAll('.tabgroup-head').length===1 && document.querySelectorAll('.tabgroup .tab').length===2"))
  await pressKey(win, 'Escape')
  check('workspace-dismissed', await until("!document.querySelector('.utility-card')"))

  let completions = 0
  hub.on('background:complete', (code, seconds) => { if (code === 1 && seconds >= 10) completions++ })
  backend.write(second, "sleep 10.2; printf 'PARK_%s\\n' HIGHLIGHT; false\r")
  check('task-start', await waitUntil(() => backend.tabBusy(second), 3000, 80))
  await js('window.__e2eCloseTab(1)')
  check('park-dialog', await until("window.__e2eDialog()==='tab'"))
  await js("window.__e2eDialogClick('park')")
  check('parked', await until('window.__e2eTabIds().length===5'))
  await js('window.__e2eOpenBackground()')
  check('parked-running', await until("document.querySelector('.bg-title')?.textContent.includes('运行中')"))
  check('parked-resources', await until("document.querySelector('.bg-resources')?.textContent.includes('MiB')"))
  check('parked-complete', await waitUntil(() => completions === 1, 15000, 100))
  check('parked-failed', await until("!!document.querySelector('.bg-title [data-failed]')"))
  await pressKey(win, 'Escape')
  check('background-close-focus', await until("!window.__e2eDialog() && !!document.activeElement.closest('.xterm')"))
  await key('H')
  check('search-background', await until("!!document.querySelector('.utility-card input[type=search]')"))
  await enterValue(input, 'PARK_HIGHLIGHT')
  check('background-match', await until("document.querySelector('.search-group strong')?.textContent.includes('后台')"))
  await pressKey(win, 'Enter')
  check('replay-highlight', await until("window.__e2eSelection('" + second + "')?.includes('PARK_HIGHLIGHT')"))
  check('restored-status', completions === 1 && await until("!!document.querySelector('.tab.active .task-status[data-failed]')"))
  tmux('kill-server')
  check('confirmed-exit', await waitUntil(() => !backend.disconnected && !backend.windowIds().size, 6500, 100))
  // 主进程先确认退出，渲染进程异步收到退出和连接就绪通知。
  check('exit-visible', await until("!!document.querySelector('.tab.active.exited') && !document.querySelector('.connection-notice')"))
  await key('T')
  check('fresh-after-exit', await waitUntil(() => !!backend.describe() && backend.describe()?.socketName !== socketName &&
    backend.windowIds().size === 1, 5000, 100))
  console.log('E2E_RESILIENCE_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(0)
  }
}

export async function runProductivity(win: BrowserWindow, ctx: InteractionTest) {
  const { backend, waitUntil, settingsStore, pressKey, typeChars, delay } = ctx
  const js = <T,>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const key = (k: string) => pressKey(win, k, ['ctrl', 'shift'])
  const until = (expr: string) => waitUntil(() => js<boolean>(expr), 5000, 50)
  const click = (selector: string) => js('document.querySelector(' + JSON.stringify(selector) + ').click()')
  function check(name: string, ok: boolean) {
    if (!ok) throw Error('productivity: ' + name)
    console.log('E2E_PRODUCTIVITY', name, 'ok')
  }

  const home = app.getPath('home')
  const project = join(home, 'test; repo')
  mkdirSync(join(project, 'sub'), { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'demo', project])
  const history = '.utility-overlay[data-dialog=history]'
  const toggle = history + ' .utility-row:last-child input'
  const dialog = "!!document.querySelector('" + history + "')"
  const codes = "[...document.querySelectorAll('.history-list code')].map(e => e.textContent)"
  const command = 'echo UNIQUE >> "$HOME/log"'
  check('opt-in', !settingsStore.get().commandHistory)
  await key('R')
  check('open-history', await until(dialog))
  await click(toggle)
  check('enable', await waitUntil(() => settingsStore.get().commandHistory, 2000))
  await pressKey(win, 'Escape')
  check('close-history', await until('!' + dialog))
  await js('window.__e2eStart(1)')
  check('boot', await until('window.__e2e.done && window.__e2e.created === 1'))
  const [first, second] = await js<string[]>('window.__e2eTabIds()')
  backend.write(second, 'cd "$HOME/test; repo/sub"\r')
  check('cwd', await until("document.querySelector('.status-directory')?.textContent.endsWith('/test; repo/sub')"))
  check('branch', await until("document.querySelector('.status-git')?.textContent.trim() === 'demo'"))
  await click('.status-directory')
  check('copy-path', await clipboard.readText() === join(project, 'sub'))
  backend.write(second, command + '\r')
  check('echo-file', await waitUntil(() => {
    try { return readFileSync(join(home, 'log'), 'utf8') === 'UNIQUE\n' } catch { return false }
  }, 2500))
  backend.write(second, ' echo PRIVATE_TEST\r')
  check('leading-space', await until("window.__e2ePaneHas(1, 'PRIVATE_TEST')"))
  const long = 'echo 中文_' + 'abcdefghij '.repeat(18) + 'end'
  backend.write(second, long + '\r')
  backend.write(second, 'sleep 1.1; false\r')
  check('running', await until("document.querySelector('.status-task')?.textContent.includes('运行中')"))
  check('exit-code', await until("!!document.querySelector('.status-task')?.textContent.match(/退出 1 · [1-9]\\d*s/)"))
  await key('R')
  check('command-text', await until(codes + '.includes(' + JSON.stringify(command) + ')'))
  check('private-skipped', await js<boolean>(codes + ".every(s => !s.includes('PRIVATE_TEST'))"))
  check('wrapped-command', await until(codes + '.includes(' + JSON.stringify(long) + ')'))
  check('project-root', await until("document.querySelector('.utility-card label:nth-of-type(2)')?.title.endsWith('/test; repo')"))
  await click(history + ' label:nth-of-type(2) input')
  check('project-filter', await until(codes + ".length === 3 && " + codes + ".includes('sleep 1.1; false')"))
  await js("document.querySelector('.utility-card input[type=search]').focus()")
  await typeChars(win, 'unique')
  check('search', await until(codes + '.length === 1 && ' + codes + '[0] === ' + JSON.stringify(command)))
  await click('.history-list button[title="收藏到本机"]')
  check('favorite', await until("!!document.querySelector('.history-list button[title=取消收藏]')"))
  await pressKey(win, 'Escape')
  await pressKey(win, 'Tab', ['ctrl'])
  check('other-tab', await until("document.querySelector('.tab-view:not([style*=none])')?.dataset.tabId === '" + first + "'"))
  await key('R')
  check('reopen', await until(dialog))
  await click(toggle)
  check('only-favorite-remains', await until(codes + '.length === 1 && ' + codes + '[0] === ' + JSON.stringify(command)))
  backend.write(first, 'sleep 20\r')
  check('busy-start', await waitUntil(() => backend.paneBusy(first), 3000, 50))
  await click('.history-row .current')
  check('busy-refused', await until("!!document.querySelector('.utility-card [role=alert]') && !window.__e2ePaneHas(0, 'UNIQUE')"))
  backend.write(first, '\x03')
  check('busy-end', await waitUntil(async () => !(await backend.paneBusy(first)), 3000, 50))
  await js("document.querySelector('.utility-card input[type=search]').focus()")
  await pressKey(win, 'Enter')
  check('insert', await until("window.__e2ePaneHas(0, 'UNIQUE')"))
  await delay(250)
  check('no-enter', readFileSync(join(home, 'log'), 'utf8') === 'UNIQUE\n')
  backend.write(first, '\x03')
  await key('D')
  const panes = 'window.__e2eSplitState().panes'
  check('split', await until(panes + '.length === 2 && ' + panes + '.some(p => p.active && p.left > 0)'))
  const sibling = await js<string>(panes + '.find(p => p.active).id')
  check('compact', (await backend.paneIndex(true)).filter((p) => p.cwd === '' && p.layout === '-').length === 3)
  check('reject-other-tab', await backend.swapPanes(first, second).then(() => false, () => true))
  check('reject-layout', await backend.arrangePanes(sibling, 'other').then(() => false, () => true))
  await pressKey(win, 'ArrowLeft', ['ctrl', 'shift', 'alt'])
  const active = panes + ".find(p => p.active && p.id === '" + sibling + "')"
  check('shortcut-swap', await until(active + '?.left === 0'))
  await delay(250)
  const point = (selector: string) => js<{ x: number; y: number }>(
    "(() => { const r = document.querySelector(" + JSON.stringify(selector) +
    ").getBoundingClientRect(); return { x: Math.round(r.x + r.width/2), y: Math.round(r.y + r.height/2) } })()")
  const from = await point('.pane-box.active .pane-swap')
  const to = await point('.pane-box[data-pane-id="' + first + '"]')
  const mouse = (type: 'mouseDown' | 'mouseUp' | 'mouseMove', pos: typeof from) =>
    win.webContents.sendInputEvent({ type, ...pos, button: 'left', clickCount: 1 })
  mouse('mouseMove', from)
  mouse('mouseDown', from)
  mouse('mouseMove', to)
  check('drop-target', await until("!!document.querySelector('.pane-box[data-swap-target]')"))
  await pressKey(win, 'Escape')
  check('drag-cancel', await until("!document.querySelector('.pane-box[data-swap-target]')"))
  mouse('mouseUp', to)
  mouse('mouseMove', from)
  mouse('mouseDown', from)
  mouse('mouseMove', to)
  check('drag-again', await until("!!document.querySelector('.pane-box[data-swap-target]')"))
  mouse('mouseUp', to)
  check('drag-swap', await until(active + '?.left > 0'))
  check('keep-focus', await until("!!document.activeElement.closest('.pane-box.active')"))
  backend.write(sibling, 'read -r -p "INPUT> " answer\r')
  check('builtin-read', await waitUntil(() => backend.paneBusy(sibling), 2500, 50) && !await backend.canInsert(sibling))
  await key('W')
  check('protect-read', await until("window.__e2eDialog() === 'tab'"))
  await pressKey(win, 'Escape')
  backend.write(sibling, '\x03')
  check('prompt', await waitUntil(() => backend.canInsert(sibling), 3000, 50))
  backend.write(sibling, 'sleep 20 &\r')
  check('job-with-prompt', await waitUntil(async () => await backend.paneBusy(sibling) && await backend.canInsert(sibling), 3000, 50))
  backend.write(sibling, 'kill %1\r')
  // tmux 的 tiled 在两个窗格时与上下均分相同。第三个窗格才能验证平铺换列。
  await key('E')
  check('third-pane', await until(panes + '.length === 3'))
  await backend.arrangePanes(sibling, 'even-vertical')
  check('vertical', await until(panes + '.every(p => p.left === 0) && ' + panes + '.some(p => p.top > 0)'))
  await backend.arrangePanes(sibling, 'even-horizontal')
  check('horizontal', await until(panes + '.every(p => p.top === 0) && ' + panes + '.some(p => p.left > 0)'))
  await pressKey(win, 'T', ['ctrl', 'alt', 'shift'])
  check('tile', await until(panes + '.some(p => p.top > 0) && ' + panes + '.some(p => p.left > 0)'))
  await key('Enter')
  check('zoom', await until('window.__e2eSplitState().zoomBadge'))
  await click('.pane-zoom-badge')
  check('restore', await until('!window.__e2eSplitState().zoomBadge'))
  await js('window.__e2eSettings(true)')
  check('settings', await until("!!document.querySelector('[data-key=nav-terminal]')"))
  await click('[data-key=nav-terminal]')
  check('status-controls', await until("!!document.querySelector('[data-setting=statusBar]')"))
  await click('[data-setting=statusTask]')
  check('task-off', await until("!document.querySelector('.status-task') && !!document.querySelector('.status-directory')"))
  await click('[data-setting=statusBar]')
  check('status-off', await until("!document.querySelector('.terminal-status')"))
  await click('[data-setting=statusBar]')
  check('status-on', await until("!!document.querySelector('.status-directory') && !document.querySelector('.status-task')"))
  await js('window.__e2eSettings(false)')
  await js('window.__e2eStart(11)')
  check('overflow', await until("window.__e2e.done && window.__e2e.created === 11 && document.querySelector('.tabs').scrollLeft > 0 && document.querySelector('.tab.active').getBoundingClientRect().right <= document.querySelector('.tabs').getBoundingClientRect().right + 1"))
  console.log('E2E_PRODUCTIVITY_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(0)
  }
}

// 真实 shell 的提示符、退出码与 PTY 键盘字节。可选程序未安装时明确列出。
export async function runProtocol(win: BrowserWindow, ctx: InteractionTest) {
  const { backend, hub, delay, waitUntil, pressKey } = ctx
  const js = <T,>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const until = (expr: string) => waitUntil(() => js<boolean>(expr), 4500, 50)
  const check = (name: string, ok: boolean, detail = '') => {
    if (!ok) throw Error('protocol: ' + name + ' ' + detail)
    console.log('E2E_PROTOCOL', name, 'ok')
  }
  const history = () => pressKey(win, 'R', ['ctrl', 'shift'])
  await history()
  check('history', await until("!!document.querySelector('[data-dialog=history]')"))
  await js("document.querySelector('[data-dialog=history] .utility-row:last-child input').click()")
  await pressKey(win, 'Escape')
  const streams = new Map<string, string>()
  const collect = (id: string, text: string) => streams.set(id, (streams.get(id) ?? '') + text)
  hub.on('term:data', collect)
  // sendInputEvent queues Escape. Do not let it close the following shell menu.
  const historyClosed = () => until("!document.querySelector('[data-dialog=history]')")
  check('history-closed', await historyClosed())
  for (const shell of ['zsh', 'fish']) {
    const menu = await js<{ open: boolean; items: { name: string; disabled: boolean }[] }>('window.__e2eNewTabToggle()')
    check(shell + '-menu-open', menu.open)
    const i = menu.items.findIndex((e) => e.name.trim() === shell && !e.disabled)
    if (i < 0) {
      console.log('E2E_PROTOCOL_SKIP', shell)
      await js('window.__e2eNewTabToggle()')
      continue
    }
    const before = await js<number>('window.__e2eTabIds().length')
    await js("document.querySelectorAll('.menu .menu-item')[" + i + "].click()")
    check(shell + '-created', await until('window.__e2eTabIds().length > ' + before))
    const id = await js<string>('window.__e2eTabIds().at(-1)')
    check(shell + '-prompt', await waitUntil(() => streams.get(id)?.includes('133;B') ?? false, 3500), JSON.stringify(streams.get(id)?.slice(-500)))
    const cmd = 'echo ' + shell + '_HISTORY; false'
    backend.write(id, cmd + '\r')
    check(shell + '-exit', await until("document.querySelector('.status-task')?.textContent.includes('退出 1')"), JSON.stringify(streams.get(id)?.slice(-500)))
    await history()
    check(shell + '-history', await until("[...document.querySelectorAll('.history-row code')].some(e=>e.textContent===" + JSON.stringify(cmd) + ")"),
      JSON.stringify(streams.get(id)?.slice(-500)))
    await pressKey(win, 'Escape')
    check(shell + '-history-closed', await historyClosed())
  }
  await js('window.__e2eStart(1)')
  check('bash', await until('window.__e2e.done && window.__e2e.created===1'))
  const id = await js<string>('window.__e2eTabIds().at(-1)')
  await js('window.__e2eSettings(true)')
  check('options', await until("!!document.querySelector('[data-key=nav-terminal]')"))
  await js("document.querySelector('[data-key=nav-terminal]').click()")
  check('unicode-option', await until("!!document.querySelector('[data-setting=graphemes]')"))
  await js("document.querySelector('[data-setting=graphemes]').click()")
  await js('window.__e2eSettings(false)')
  await delay(150)
  backend.write(id, "printf '\\033[2J\\033[H👩‍💻A中B\\n'\r")
  check('emoji-zwj', await until("window.__e2eWidths('" + id + "').slice(0,6).join() === '2,0,1,2,0,1'"))
  const pass = () => pressKey(win, 'P', ['ctrl', 'alt'])
  backend.write(id, "stty raw -echo; printf '\\033[>1u\\033[?u'; exec stdbuf -o0 od -An -tx1 -w1 -v\r")
  const bytes = () => Buffer.from([...(streams.get(id) ?? '').matchAll(/(?:^|u) ([\da-f]{2})$/gm)].map((m) => m[1]).join(''), 'hex').toString('latin1')
  check('query', await waitUntil(() => bytes().includes('\x1b[?1u'), 4000, 40), JSON.stringify(streams.get(id)?.slice(-300)))
  await pass()
  check('pass-on', await until("!!document.querySelector('.direct-keys')"))
  await pressKey(win, 'T', ['ctrl', 'shift'])
  await pressKey(win, 'Enter', ['shift'])
  await pressKey(win, 'Escape')
  await pressKey(win, 'J', ['ctrl'])
  await delay(150)
  check('pty-bytes', bytes() === '\x1b[?1u\x1b[116;6u\x1b[13;2u\x1b[27u\x1b[106;5u', JSON.stringify(bytes()))
  await pass()
  check('pass-off', await until("!document.querySelector('.direct-keys')"))
  // 通过隔离测试的 tmux 客户端向同一 PTY 输出协商序列，验证备用屏独立、出栈恢复。
  const tty = execFileSync('tmux', ['-L', backend.describe()!.socketName, 'list-panes', '-s', '-F', '#{pane_tty} #{pane_current_command}'],
    { encoding: 'utf8' }).split('\n').find((line) => line.endsWith(' od'))?.split(' ')[0]
  if (!tty?.startsWith('/dev/pts/')) throw Error('test PTY missing')
  writeFileSync(tty, '\x1b[?1049h\x1b[?u\x1b[?1049l\x1b[?u\x1b[<u\x1b[?u')
  check('stacks', await waitUntil(() => bytes().endsWith('\x1b[?0u\x1b[?1u\x1b[?0u'), 3000, 60), JSON.stringify(bytes()))
  await pressKey(win, 'J', ['ctrl'])
  check('legacy-return', await waitUntil(() => bytes().endsWith('\n'), 2000, 50))
  writeFileSync(tty, '\x1b[>3u\x1b[?u')
  check('event-mode', await waitUntil(() => bytes().endsWith('\x1b[?3u'), 2000, 50))
  const dbg = win.webContents.debugger
  dbg.attach('1.3')
  try {
    // 先松开 Ctrl，再松开 J。应用仍需收到 J 的释放事件，修饰键状态应为 0。
    const j = { key: 'j', code: 'KeyJ', windowsVirtualKeyCode: 74 }
    await dbg.sendCommand('Input.dispatchKeyEvent', { ...j, type: 'rawKeyDown', modifiers: 2 })
    await dbg.sendCommand('Input.dispatchKeyEvent', { ...j, type: 'keyUp', modifiers: 0 })
  } finally { dbg.detach() }
  check('modifier-released-first', await waitUntil(() => bytes().endsWith('\x1b[106;5u\x1b[106;1:3u'), 2000, 50), JSON.stringify(bytes()))
  hub.off('term:data', collect)
  console.log('E2E_PROTOCOL_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) { await backend.dispose(); app.exit(0) }
}

export async function runEfficiency(win: BrowserWindow, ctx: InteractionTest) {
  const { backend, waitUntil, pressKey, typeChars, delay } = ctx
  const js = <T,>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const key = (k: string) => pressKey(win, k, ['ctrl', 'shift'])
  const chord = (k: string) => pressKey(win, k, ['ctrl', 'shift', 'alt'])
  const until = (expr: string) => waitUntil(() => js<boolean>(expr), 5000, 50)
  function check(name: string, ok: boolean) {
    if (!ok) throw Error('efficiency: ' + name)
    console.log('E2E_EFFICIENCY', name, 'ok')
  }
  const ids = 'window.__e2eTabIds()'
  const panes = 'window.__e2eSplitState().panes'
  const active = "document.querySelector('.tab-view:not([style*=none])')?.dataset.tabId"
  const click = (s: string) => js('document.querySelector(' + JSON.stringify(s) + ').click()')
  await key('R')
  check('history', await until("!!document.querySelector('[data-dialog=history]')"))
  await click('[data-dialog=history] .utility-row:last-child input')
  await pressKey(win, 'Escape')
  await delay(200)
  await js('window.__e2eStart(1)')
  check('new-tab', await until('window.__e2e.done && window.__e2e.created === 1'))
  const [, second] = await js<string[]>(ids)
  backend.write(second, 'echo TOKEN=privateValue\rfalse\r')
  await delay(450)
  await key('R')
  check('failed-status', await until("document.querySelector('.history-list')?.textContent.includes('退出 1')"))
  check('excluded', await js<boolean>("!document.querySelector('.history-list').textContent.includes('privateValue')"))
  check('memory-only', await js<boolean>("!localStorage.getItem('term-manager.recent.v1')"))
  await js("[...document.querySelectorAll('.utility-card button')].find(b => b.textContent === '新增模板').click()")
  check('template', await until("!!document.querySelector('[name=cmd]')"))
  await js("document.querySelector('[name=cmd]').value='echo {{path}} > $HOME/should-not-run';document.querySelector('[name=group]').value='demo';document.querySelector('[name=cmd]').form.requestSubmit()")
  check('group', await until("document.querySelector('select[aria-label=收藏分组]')?.textContent.includes('demo')"))
  await js("[...document.querySelectorAll('.history-list code')].find(b => b.textContent.includes('{{path}}')).click()")
  check('parameters', await until("!!document.querySelector('.template-values input')"))
  await js("document.querySelector('.template-values input').value='one two';document.querySelector('.template-values').requestSubmit()")
  check('quote', await until("window.__e2ePaneHas(1, \"echo 'one two'\")"))
  await delay(200)
  check('no-enter', execFileSync('test', ['!', '-e', join(app.getPath('home'), 'should-not-run')]).length === 0)
  backend.write(second, '\x03')
  await js('window.__e2eSettings(true)')
  check('shortcut-settings', await until("!!document.querySelector('[data-key=nav-shortcuts]')"))
  await click('[data-key=nav-shortcuts]')
  check('native-default', await until("document.querySelector('[data-numbered]')?.checked === false"))
  await click('[data-numbered]')
  check('enable-numbers', await until("document.querySelector('[data-numbered]')?.checked === true"))
  await js('window.__e2eSettings(false)')
  await pressKey(win, '1', ['ctrl'])
  check('number', await until(active + ' === ' + ids + '[0]'))
  await pressKey(win, 'Y', ['ctrl', 'alt'])
  check('previous', await until(active + ' === ' + ids + '[1]'))
  await key('A')
  check('picker', await until("document.querySelectorAll('[data-dialog=tabs] code').length === 2"))
  await pressKey(win, 'Escape')
  await key('D')
  check('split', await until(panes + '.length === 2 && ' + panes + '.some(p => p.active && p.left > 0)'))
  const from = await js<string>(panes + '.find(p => p.active).id')
  await chord('N')
  check('naming', await until("!!document.querySelector('input[name=caption]')"))
  await typeChars(win, 'logs')
  await pressKey(win, 'Enter')
  check('caption', await until("document.querySelector('.pane-caption')?.textContent === 'logs'"))
  const width = await js<number>(panes + '.find(p => p.active).cols')
  await pressKey(win, 'ArrowLeft', ['alt', 'shift'])
  check('resize', await until(panes + '.find(p => p.active).cols < ' + width))
  backend.write(from, 'cd /tmp; echo $$ > "$HOME/pid"; echo SAVED_$((5+8))\r')
  check('shell', await until("window.__e2ePaneHas(2, 'SAVED_13')"))
  await chord('D')
  check('break', await until(ids + '.length === 3 && ' + active + ' === ' + ids + '[2]'))
  check('replay', await until("window.__e2ePaneHas(2, 'SAVED_13')"))
  await chord('M')
  check('join', await until(ids + '.length === 2 && ' + panes + '.length === 2 && ' + panes + '.some(p => p.active)'))
  const joined = await js<string>(panes + '.find(p => p.active).id')
  check('cwd', (await backend.paneIndex()).some((p) => p.id === joined && p.cwd === '/tmp'))
  backend.write(joined, 'test $$ = "$(cat "$HOME/pid")" && echo KEPT_$((6*7))\r')
  check('process', await until("window.__e2ePaneHas(2, 'KEPT_42')"))
  check('name-preserved', await until("document.querySelector('.pane-caption')?.textContent === 'logs'"))
  await key('T')
  check('before-close', await until(ids + '.length === 3'))
  await delay(350)
  await key('W')
  check('closed', await until(ids + '.length === 2'))
  await key('A')
  check('closed-list', await until("!!document.querySelector('.closed-tabs button')"))
  await click('.closed-tabs button')
  check('reopened', await until(ids + '.length === 3'))
  await pressKey(win, '1', ['ctrl'])
  check('drag-target', await until(active + ' === ' + ids + '[0]'))
  await js(`(() => {
    const dataTransfer = new DataTransfer()
    const source = document.querySelectorAll('.tab')[2]
    const target = document.querySelector('.tab-view:not([style*=none]) .pane-box')
    for (const [element, type] of [[source, 'dragstart'], [target, 'dragover'], [target, 'drop'], [source, 'dragend']]) {
      element.dispatchEvent(new DragEvent(type, { dataTransfer, bubbles: true, cancelable: true }))
    }
  })()`)
  check('drag-join', await until(ids + '.length === 2 && ' + panes + '.length === 2'))
  console.log('E2E_EFFICIENCY_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(0)
  }
}

export async function runRecovery(win: BrowserWindow, ctx: InteractionTest) {
  const { backend, settingsStore, waitUntil, pressKey, delay } = ctx
  const js = <T,>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const key = (k: string) => pressKey(win, k, ['ctrl', 'shift'])
  const until = (expr: string) => waitUntil(() => js<boolean>(expr), 6000, 50)
  const click = (s: string) => js('document.querySelector(' + JSON.stringify(s) + ').click()')
  function check(name: string, ok: boolean) {
    if (!ok) throw Error('recovery: ' + name)
    console.log('E2E_RECOVERY', name, 'ok')
  }
  const config = async () => {
    await js('window.__e2eSettings(true)')
    check('settings', await until("!!document.querySelector('[data-key=nav-terminal]')"))
    await click('[data-key=nav-terminal]')
    check('controls', await until("!!document.querySelector('[data-setting=autoWorkspace]')"))
  }
  const recent = "localStorage.getItem('term-manager.recent.v1')"
  const saved = "localStorage.getItem('term-manager.autosave.v1')"
  check('defaults', !settingsStore.get().historyDays && !settingsStore.get().autoWorkspace)
  settingsStore.set({ scrollbackLines: 50000, scrollbackBudget: 20000, commandHistory: true, historyDays: 1 })
  await config()
  await click('[data-setting=autoWorkspace]')
  check('enabled', await waitUntil(() => settingsStore.get().autoWorkspace, 2000, 50))
  await js('window.__e2eSettings(false)')
  await js('window.__e2eStart(1)')
  check('new-shell', await until('window.__e2e.done && window.__e2e.created === 1'))
  check('budget', await until('window.__e2eBudgets().length === 2 && window.__e2eBudgets().every(n => n===10000)'))
  const [, second] = await js<string[]>('window.__e2eTabIds()')
  backend.write(second, 'echo KEEP_THIS\r')
  check('recorded', await until(recent + "?.includes('KEEP_THIS')"))
  check('snapshot', await until('JSON.parse(' + saved + ')?.[0]?.tabs.length === 2'))
  await key('O')
  check('listed', await until("!!document.querySelector('.snapshots button')"))
  await click('.snapshots button')
  const file = join(app.getPath('home'), 'layout.json')
  const original = dialog.showSaveDialog
  try {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    await click('[data-export]')
    check('export', await until("document.querySelector('.utility-card')?.textContent.includes('已导出布局')"))
  } finally { dialog.showSaveDialog = original }
  const data = JSON.parse(readFileSync(file, 'utf8'))
  check('no-history', data.version === 1 && !data.workspace.command && !JSON.stringify(data).includes('KEEP_THIS'))
  const upload = () => js("(() => {const f = document.querySelector('.utility-card input[type=file]');const dt=new DataTransfer();" +
    "dt.items.add(new File([" + JSON.stringify(JSON.stringify(data)) + "],'test.json'));f.files=dt.files;" +
    "f.dispatchEvent(new Event('change',{bubbles:true}))})()")
  const profile = data.workspace.tabs[0].tab.profileId
  data.workspace.tabs[0].tab.profileId = 'unknown'
  await upload()
  check('reject-profile', await until("!!document.querySelector('.utility-card [role=alert]')"))
  data.workspace.tabs[0].tab.profileId = profile
  data.workspace.tabs[0].directories = ['/original-project']
  data.workspace.tabs[1].directories = ['/original-project/sub']
  data.workspace.command = 'echo SHOULD_NOT_RUN'
  await upload()
  check('import', await until("document.querySelector('.utility-card')?.textContent.includes('已导入本地')"))
  check('strip-command', await js<boolean>("!document.querySelector('.utility-card input[type=checkbox]') && !localStorage.getItem('term-manager.workspaces.v1').includes('SHOULD_NOT_RUN')"))
  const projectCopy = join(app.getPath('home'), 'other project')
  mkdirSync(projectCopy)
  const setProjectField = async (selector: string, value: string) => js(`(() => {
    const field = document.querySelector(${JSON.stringify(selector)})
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(field, ${JSON.stringify(value)})
    field.dispatchEvent(new Event('input',{bubbles:true}))
  })()`)
  await click('.project-copy summary')
  await setProjectField('[data-project-name]', 'relocated')
  await setProjectField('[data-project-root]', projectCopy)
  await click('[data-project-copy]')
  check('project-missing', await until("!!document.querySelector('.utility-card [role=alert]')") && backend.windowIds().size===2)
  mkdirSync(join(projectCopy,'sub'))
  await click('[data-project-copy]')
  check('project-cloned', await until("JSON.parse(localStorage.getItem('term-manager.workspaces.v1'))[0].name==='relocated'"))
  check('project-original', await js<boolean>("JSON.parse(localStorage.getItem('term-manager.workspaces.v1'))[1].tabs[1].directories[0]==='/original-project/sub'"))
  await click('[data-restore]')
  check('append', await until("!document.querySelector('.utility-card') && window.__e2eTabIds().length === 4"))
  await delay(150)
  check('resize-budget', await until('window.__e2eBudgets().every(n => n===5000)'))
  const dirs=(await backend.paneIndex()).map(p=>p.cwd)
  check('project-paths',dirs.includes(projectCopy)&&dirs.includes(join(projectCopy,'sub')))
  await key('O')
  check('project-dialog', await until("!!document.querySelector('[data-project-save]')"))
  await setProjectField('.utility-card form input','local project')
  await setProjectField('.utility-card form > input','echo SHOULD_NOT_RUN')
  // DOM click() 不会先聚焦按钮。通过真实鼠标事件检查保存过程中禁用按钮后的焦点。
  const savePoint = await js<{ x: number; y: number }>(`(() => {
    const button = document.querySelector('[data-project-save]')
    button.scrollIntoView({ block: 'center' })
    const rect = button.getBoundingClientRect()
    const x = Math.round(rect.left + rect.width / 2), y = Math.round(rect.top + rect.height / 2)
    if (button.disabled || !button.contains(document.elementFromPoint(x, y))) throw Error('project save unavailable')
    return { x, y }
  })()`)
  win.webContents.sendInputEvent({ type: 'mouseMove', ...savePoint })
  for (const type of ['mouseDown', 'mouseUp'] as const) {
    win.webContents.sendInputEvent({ type, ...savePoint, button: 'left', clickCount: 1 })
  }
  check('project-local',await until(`(() => {
    const w=JSON.parse(localStorage.getItem('term-manager.workspaces.v1'))[0]
    const ready = document.querySelector('.utility-card .perm-actions button')?.disabled === false &&
      document.querySelector('.utility-card form input')?.value === ''
    return ready && w.name==='local project' && !w.command && w.tabs.length<=2 && w.tabs.every(t=>t.directories.every(d=>d.startsWith(${JSON.stringify(projectCopy)})))
  })()`))
  check('project-save-focus', await until("!!document.querySelector('.utility-card [data-export]:enabled') && !!document.activeElement?.closest('.utility-card')"))
  await pressKey(win,'Escape')
  check('project-dismiss',await until("!document.querySelector('.utility-card')"))
  await config()
  await click('[data-setting=autoWorkspace]')
  check('erase-snapshot', await until('!' + saved))
  await click('[data-setting=commandHistory]')
  check('erase-recent', await until('!' + recent))
  console.log('E2E_RECOVERY_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(0)
  }
}
