import { app, type BrowserWindow } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SuiteContext } from './context'
import { argvFlag, delay, waitUntil, pressKey } from './helpers'

export async function runBrand(win: BrowserWindow, ctx: SuiteContext) {
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const check = async (name: string, expr: string) => {
    if (!(await waitUntil(() => js<boolean>(expr), 3000, 40))) throw Error('brand: ' + name)
    console.log('E2E_BRAND', name, 'ok')
  }
  const snap = async (name: string) => {
    const dir = argvFlag('--e2e-out')
    if (!dir) return
    mkdirSync(dir, { recursive: true })
    await delay(500)
    writeFileSync(join(dir, name + '.png'), (await win.webContents.capturePage()).toPNG())
    if (name === 'about-dark' || name === 'night-shift') {
      const area = await js<Electron.Rectangle>(`(() => {
        const {x,y,width,height} = document.querySelector('.night-banner').getBoundingClientRect()
        return {x:Math.round(x),y:Math.round(y),width:Math.round(width),height:Math.round(height)}
      })()`)
      writeFileSync(join(dir, name + '-banner.png'), (await win.webContents.capturePage(area)).toPNG())
    }
  }
  const click = (s: string) => js('document.querySelector(' + JSON.stringify(s) + ').click()')
  const about = '[data-key=nav-about]'
  const appearance = '[data-key=nav-appearance]'
  await check('ready', "window.__e2eTabIds().length === 1 && !!document.querySelector('.newtab-split')")
  await js('window.__e2eSettings(true)')
  await check('settings', "!!document.querySelector('[data-key=nav-about]')")
  await js("window.__e2eTheme('dark')")
  await check('dark', "document.documentElement.dataset.theme === 'dark'")
  await click(about)
  await check(
    'version',
    "document.querySelector('.about-info')?.textContent.includes(" +
      JSON.stringify(__APP_VERSION__) +
      ") && document.querySelector('.brand-mark img').naturalWidth > 0"
  )
  await check(
    'sky',
    `(async () => {
    const sky = getComputedStyle(document.querySelector('.night-sky')).backgroundImage
    const img = new Image()
    img.src = sky.slice(5,-2)
    try { await img.decode(); return img.naturalWidth > 0 } catch { return false }
  })()`
  )
  await snap('about-dark')
  const count = ctx.inputCount()
  for (let i = 0; i < 4; i++) await click('.brand-mark')
  await check(
    'hidden',
    "document.querySelectorAll('.night-stars .lit').length===4 && !document.querySelector('.night-cat')"
  )
  await js("document.querySelector('.brand-mark').focus()")
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Enter' })
  win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' })
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Enter' })
  await check(
    'awake',
    "document.querySelector('.night-message').textContent.includes('值班') && !!document.querySelector('.night-cat')"
  )
  await snap('night-shift')
  await pressKey(win, 'Tab')
  await check('focus', "document.activeElement.matches('.night-cat')")
  await pressKey(win, 'Space')
  await check(
    'pet',
    "!!document.querySelector('.night-heart') && document.querySelector('.night-message').textContent.includes('光标')"
  )
  await snap('night-pet')
  if (ctx.inputCount() !== count) throw Error('brand: terminal input leaked')
  await click('.brand-mark')
  await check('sleep', "!document.querySelector('.night-cat,.night-stars')")
  await click(appearance)
  await js("window.__e2eTheme('light')")
  await check('light', "document.documentElement.dataset.theme === 'light'")
  await click(about)
  await snap('about-light')
  win.setContentSize(720, 480)
  await check(
    'narrow',
    "window.innerWidth <= 720 && document.querySelector('.settings-panel').scrollWidth <= document.querySelector('.settings-panel').clientWidth"
  )
  const debug = win.webContents.debugger
  debug.attach('1.3')
  try {
    await debug.sendCommand('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
    })
    for (let i = 0; i < 5; i++) await click('.brand-mark')
    await check(
      'reduced-motion',
      `!!document.querySelector('.night-cat') &&
      matchMedia('(prefers-reduced-motion: reduce)').matches &&
      !document.querySelector('.night-banner').getAnimations({subtree:true}).length`
    )
    await check(
      'hit-target',
      `(() => {
      const cat = document.querySelector('.night-cat')
      const r = cat.getBoundingClientRect()
      return cat.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
    })()`
    )
    await snap('about-narrow')
  } finally {
    debug.detach()
  }
  await click(appearance)
  await click(about)
  await check(
    'reset',
    "!!document.querySelector('.brand-mark') && !document.querySelector('.night-cat,.night-stars')"
  )
  await pressKey(win, 'Escape')
  await check(
    'restore-terminal',
    "!document.querySelector('.settings') && !!document.activeElement.closest('.xterm')"
  )
  console.log('E2E_BRAND_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) {
    await ctx.backend.dispose()
    app.exit(0)
  }
}
