import { app, clipboard, type BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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
  const input = '.utility-card [type=search]'
  await key('H')
  check('global-open', await until("!!document.querySelector('.utility-card input[type=search]')"))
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
  await key('O')
  check('template-intact', await until("!!document.querySelector('.utility-results button')"))
  await click('.utility-results button')
  await click('[data-restore]')
  check('skip-available', await until("!!document.querySelector('[data-skip]')"))
  await click('[data-skip]')
  check('skip-affected', await until("!!document.querySelector('.utility-card [role=status]')") && backend.windowIds().size === 5)
  check('summary-focused', await until("!!document.activeElement.closest('.utility-card')"))
  await pressKey(win, 'Escape')
  check('workspace-dismissed', await until("!document.querySelector('.utility-card')"))

  let completions = 0
  hub.on('background:complete', (code, seconds) => { if (code === 1 && seconds >= 10) completions++ })
  backend.write(second, "sleep 10.2; printf 'PARK_%s\\n' HIGHLIGHT; false\r")
  check('task-start', await waitUntil(() => backend.tabBusy(second), 3000, 80))
  await js('window.__e2eCloseTab(1)')
  check('park-dialog', await until("window.__e2eDialog()==='tab'"))
  await js("window.__e2eDialogClick('park')")
  check('parked', await until('window.__e2eTabIds().length===4'))
  await js('window.__e2eOpenBackground()')
  check('parked-running', await until("document.querySelector('.bg-title')?.textContent.includes('运行中')"))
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
  console.log('E2E_PRODUCTIVITY_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(0)
  }
}
