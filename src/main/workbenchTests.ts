import { app, clipboard, dialog, type BrowserWindow } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { InteractionTest } from './interactionTests'

export async function runWorkbench(win: BrowserWindow, ctx: InteractionTest) {
  const { backend, delay, waitUntil, pressKey } = ctx
  const js = <T,>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const until = (expr: string) => waitUntil(() => js<boolean>(expr), 4500, 50)
  const check = (name: string, ok: boolean) => {
    if (!ok) throw Error('workbench ' + name)
    console.log('E2E_WORKBENCH', name, 'ok')
  }
  const click = (selector: string) => js("document.querySelector('" + selector + "').click()")
  const run = async (name: string) => {
    await pressKey(win, 'P', ['ctrl', 'shift'])
    const sel = '.palette [data-key=' + name + ']'
    if (!await until("!!document.querySelector('" + sel + "')")) throw Error('missing ' + name)
    await click(sel)
    await delay(120)
  }
  await js('window.__e2eStart(1)')
  check('boot', await until('window.__e2e.done && window.__e2e.created===1'))
  const [, id] = await js<string[]>('window.__e2eTabIds()')
  await run('read-only')
  check('lock', await until("!!document.querySelector('.reader-actions')"))
  backend.write(id, 'echo BAD > "$HOME/locked"\r')
  await delay(180)
  check('locked-write', !existsSync(join(app.getPath('home'), 'locked')))
  await run('read-only')
  backend.write(id, "printf '\\033]133;C\\007Test_%s\\n\\033]133;D;0\\007' OUTPUT\r")
  check('unlocked', await until("window.__e2ePaneHas(1,'Test_OUTPUT')"))
  await run('copy-output')
  check('copy', await clipboard.readText() === 'Test_OUTPUT')
  const file = join(app.getPath('home'), 'buffer.log')
  const save = dialog.showSaveDialog
  try {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: file })
    await run('save-log')
    check('export', await waitUntil(() => existsSync(file) && readFileSync(file, 'utf8').includes('Test_OUTPUT'), 1500, 30))
  } finally { dialog.showSaveDialog = save }
  await run('hold-output')
  backend.write(id, 'seq 1 220; echo MORE_$((7*6))\r')
  check('output', await until("window.__e2ePaneHas(1,'MORE_42')"))
  check('paused', await until('window.__e2eHeld()'))
  await run('hold-output')
  check('resume', await until('!window.__e2eHeld()'))
  const size = ctx.settingsStore.get().fontSize
  await js("[...document.querySelectorAll('.term-pane')].find(e=>e.offsetWidth).dispatchEvent(new WheelEvent('wheel',{ctrlKey:true,deltaY:-1,bubbles:true,cancelable:true}))")
  check('font', await waitUntil(() => ctx.settingsStore.get().fontSize === size + 1, 1500, 40))
  await run('resources')
  check('monitor', await until("document.querySelectorAll('button.monitor-row').length === 2"))
  check('monitor-values', await until("[...document.querySelectorAll('button.monitor-row span:not(:first-child)')].every(e=>e.scrollWidth <= e.clientWidth && e.clientWidth >= 64)"))
  await pressKey(win, 'Escape')
  const [first] = await js<string[]>('window.__e2eTabIds()')
  backend.write(first, 'echo SCR_BASE_$((7*6))\r')
  check('selection-source', await until("window.__e2ePaneHas(0,'SCR_BASE_42')"))
  check('selection-ready', await until("window.__e2eScrollSelection(0,'select')?.text === 'SCR_BASE_42'"))
  await run('sleep-tabs')
  check('keep-selection', await js<boolean>("window.__e2eScrollSelection(0,'read')?.text === 'SCR_BASE_42'"))
  await js("window.__e2eScrollSelection(0,'clear')")
  await run('sleep-tabs')
  check('suspend', await until("window.__e2eIds().length===1"))
  backend.write(first, 'echo WAKE_$((3*7))\r')
  await delay(250)
  await pressKey(win, 'Tab', ['ctrl'])
  check('awake', await until("window.__e2eIds().length===2 && window.__e2ePaneHas(window.__e2eIds().indexOf(window.__e2eTabIds()[0]),'WAKE_21')"))
  await run('sleep-tabs')
  check('keep-command-marks', await js<boolean>("window.__e2eIds().length===2"))
  await pressKey(win, 'O', ['ctrl', 'shift'])
  check('layout-form', await until("!!document.querySelector('[aria-label=工作区名称]')"))
  await ctx.typeChars(win, 'testset')
  await pressKey(win, 'Enter')
  check('preview', await until("document.querySelectorAll('[data-select-pane]').length===2"))
  await click('[data-select-pane]')
  await click('[data-restore]')
  check('partial', await until("window.__e2eTabIds().length===3 && !document.querySelector('.utility-card')"))
  backend.write(first, 'echo $$ > "$HOME/shellpid"; echo BEG_$((4*5))\r')
  const has = (s: string) => "window.__e2ePaneHas(window.__e2eIds().indexOf('" + first + "'),'" + s + "')"
  check('before-crash', await until(has('BEG_20')))
  const loaded = new Promise<boolean>((resolve) => {
    const timeout = setTimeout(() => resolve(false), 12000)
    win.webContents.once('did-finish-load', () => { clearTimeout(timeout); resolve(true) })
  })
  win.webContents.forcefullyCrashRenderer()
  check('renderer-reload', await loaded)
  check('recovered', await until('!!window.__e2eIds && window.__e2eIds().length===3 && ' + has('BEG_20')))
  backend.write(first, 'test $$ = "$(cat "$HOME/shellpid")" && echo SAME_$((4*6))\r')
  check('pid', await until(has('SAME_24')))
  await run('ssh-manager')
  check('ssh-form', await until("!!document.querySelector('.ssh-editor form')"))
  check('ssh-panel', await js<boolean>("getComputedStyle(document.querySelector('.settings-panel .ssh-editor input')).backgroundImage === 'none'"))
  const fill = async (key: string, value: string) => {
    const input = "document.querySelector('.ssh-editor input[name=" + key + "]')"
    await js(input + '.select()')
    // sendInputEvent queues keystrokes. A programmatic click can overtake
    // the remaining characters and submit a valid but truncated host.
    await ctx.typeChars(win, value)
    check('filled-' + key, await until(input + '?.value === ' + JSON.stringify(value)))
  }
  await fill('name', 'test')
  await fill('host', '-bad')
  await click('.ssh-editor button[type=submit]')
  check('reject-option', await until("!!document.querySelector('.ssh-editor [role=alert]')") &&
    ctx.settingsStore.get().connections.length === 0)
  await fill('host', 'term-fixture')
  await click('.ssh-editor button[type=submit]')
  check('save-ssh', await until("!!document.querySelector('[data-ssh-connect]')") &&
    ctx.settingsStore.get().connections[0]?.host === 'term-fixture')
  await click('[data-ssh-edit]')
  await fill('name', 'local')
  await click('.ssh-editor button[type=submit]')
  check('edit-ssh', await until("document.querySelector('.ssh-row strong').textContent === 'local'"))
  // Only the disposable local OpenSSH fixture may initiate a connection.
  if (process.env.TM_SSH_FIXTURE) {
    await click('[data-ssh-connect]')
    check('ssh-login', await until("window.__e2eIds().length===4 && window.__e2ePaneHas(3,'LOCAL_AUTHENTICATED')"))
    const remote = await js<string>('window.__e2eTabIds()[3]')
    backend.write(remote, 'hello\r')
    check('ssh-io', await until("window.__e2ePaneHas(3,'RECEIVED_hello')"))
    backend.write(remote, 'exit\r')
    check('ssh-exit', await until("!!document.querySelector('[data-ssh-state] button')"))
    await click('[data-ssh-state] button')
    check('ssh-reconnect', await until("window.__e2eTabIds().length===5 && window.__e2ePaneHas(4,'LOCAL_AUTHENTICATED')"))
    backend.write(await js<string>('window.__e2eTabIds()[4]'), 'exit\r')
    check('ssh-close', await until("!!document.querySelector('[data-ssh-state] button')"))
    await run('ssh-manager')
  }
  await click('[data-ssh-delete]')
  await click('.ssh-row button')
  check('delete-ssh', await until("!document.querySelector('[data-ssh-connect]')") &&
    ctx.settingsStore.get().connections.length === 0)
  console.log('E2E_WORKBENCH_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) { await backend.dispose(); app.exit(0) }
}
