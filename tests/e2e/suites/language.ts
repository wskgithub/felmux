import { app, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { SettingsStore } from '../../../src/main/settings/settings'
import { language } from '../../../src/shared/i18n'
import type { SuiteContext } from './context'
import { argvFlag, delay, waitUntil, pressKey } from './helpers'

export async function runLanguage(win: BrowserWindow, ctx: SuiteContext) {
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const check = async (name: string, expr: string | (() => Promise<boolean>)) => {
    const probe = typeof expr === 'string' ? () => js<boolean>(expr) : expr
    if (!(await waitUntil(probe, 6000, 60))) throw Error('language: ' + name)
    console.log('E2E_LANGUAGE', name, 'ok')
  }
  const snap = async (name: string) => {
    const dir = argvFlag('--e2e-out')
    if (!dir) return
    mkdirSync(dir, { recursive: true })
    await delay(350)
    writeFileSync(join(dir, name + '.png'), (await win.webContents.capturePage()).toPNG())
  }
  const click = (selector: string) => js('document.querySelector(' + JSON.stringify(selector) + ').click()')
  const frame = () => win.webContents.mainFrame.frames.find((f) => f.url.startsWith('tmplug://files/'))
  const files = async (expr: string) => !!(await frame()?.executeJavaScript(expr, true))
  await check(
    'lazy-first-run',
    "window.__e2eIds().length===1 && !document.querySelector('.perm-card,.plugin-panel-frame')"
  )
  await js('window.__e2ePanelToggle()')
  await check(
    'first-run',
    `document.documentElement.lang === 'en' &&
    document.querySelector('.perm-card')?.textContent.includes('Read files') && window.__e2eIds().length === 1`
  )
  await snap('permission-en')
  const typed = ctx.inputCount()
  await pressKey(win, 'F6')
  await check('keyboard-review', "document.activeElement.matches('[data-key=perm-deny]')")
  await pressKey(win, 'Tab')
  await check('keyboard-next', "document.activeElement.matches('[data-key=perm-allow]')")
  await pressKey(win, 'Tab')
  await check('keyboard-wrap', "document.activeElement.matches('[data-scope]')")
  await pressKey(win, 'Tab', ['shift'])
  await check('keyboard-back', "document.activeElement.matches('[data-key=perm-allow]')")
  await check('review-no-input', async () => ctx.inputCount() === typed)
  await click('[data-key=perm-allow]')
  await check('files-en', () =>
    files(
      "document.querySelector('#follow')?.textContent === 'Follow' && !!document.querySelector('#path').textContent"
    )
  )
  const pane = await js<string>('window.__e2eIds()[0]')
  ctx.backend.write(pane, 'before="$$:$LANG:$LC_ALL"; sleep 60 & job=$!; echo LIVE-""BEFORE\r')
  await check('shell-ready', "window.__e2ePaneHas(0,'LIVE-BEFORE')")
  const input = ctx.inputCount()
  await files(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'/',bubbles:true}))
    document.querySelector('#inputline input').value = '文件 $& {0}'`)
  const plugin = frame()
  await js('window.__e2eSettings(true)')
  const picker = "document.querySelector('[data-setting=language]')"
  await check(
    'system-en',
    picker + "?.value === 'system' && document.querySelector('.settings-title').textContent === 'Settings'"
  )
  await snap('settings-en')
  const choose = async (preference: string, expected: string) => {
    await js(
      `(() => {const el = ${picker}; el.value='${preference}'; el.dispatchEvent(new Event('change', {bubbles:true}))})()`
    )
    await check(
      'select-' + preference,
      `${picker}.value === '${preference}' && document.documentElement.lang === '${expected}'`
    )
    const saved = new SettingsStore()
    saved.load()
    if (language() !== expected || saved.get().language !== preference)
      throw Error('language: settings persistence')
  }
  await choose('zh-CN', 'zh-CN')
  await check(
    'settings-zh',
    "document.querySelector('.settings-title').textContent === '设置' && document.querySelector('[data-key=nav-shortcuts]').textContent.includes('快捷键')"
  )
  await check('files-zh', () =>
    files(
      "document.querySelector('#follow').textContent === '跟随' && document.querySelector('.il-label').textContent === '过滤:'"
    )
  )
  await check(
    'terminal-aria',
    "document.querySelector('.xterm-helper-textarea')?.getAttribute('aria-label') === '终端输入'"
  )
  await snap('settings-zh')
  await choose('en', 'en')
  await check('files-preserved', () =>
    files(
      "document.querySelector('#follow').textContent === 'Follow' && document.querySelector('#inputline input').value === '文件 $& {0}' && document.querySelector('.il-label').textContent === 'Filter:'"
    )
  )
  if (plugin !== frame()) throw Error('language: iframe replaced')
  if ((await js<string>("window.api.setSettings({language:'bad'}).then(s=>s.language)")) !== 'en')
    throw Error('invalid language accepted')
  await choose('zh-CN', 'zh-CN')
  await choose('system', 'en')
  win.setContentSize(720, 480)
  await check('narrow', 'window.innerWidth <= 720')
  for (const section of ['appearance', 'terminal', 'shortcuts', 'ssh', 'plugins', 'agents', 'about']) {
    await click('[data-key=nav-' + section + ']')
    await delay(100)
    if (section === 'terminal') {
      await check(
        'sleep-off-label',
        "document.querySelector('[data-setting=idleMinutes] option[value=\"0\"]')?.textContent === 'Never'"
      )
    }
    await snap('narrow-' + section)
    await check(
      'width-' + section,
      "['.settings-nav','.settings-panel'].every(s=>{const el=document.querySelector(s);return el && el.scrollWidth <= el.clientWidth + 1})"
    )
  }
  for (let i = 0; i < 5; i++) await click('.brand-mark')
  await check('night-shift', "document.querySelector('.night-message')?.textContent.includes('night shift')")
  await snap('night-en')
  await js('window.__e2eSettings(false)')
  if (ctx.inputCount() !== input || (await js<string>('window.__e2eIds()[0]')) !== pane)
    throw Error('language: terminal changed')
  ctx.backend.write(
    pane,
    'test "$before" = "$$:$LANG:$LC_ALL" && kill -0 "$job" && echo LIVE-""AFTER; kill "$job"\r'
  )
  await check('shell-and-job', "window.__e2ePaneHas(0,'LIVE-AFTER')")
  console.log('E2E_LANGUAGE_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) {
    await ctx.backend.dispose()
    app.exit(0)
  }
}
