import { app, type BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, rmdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SuiteContext } from './context'
import { argvFlag, delay, waitUntil, pressKey, typeChars } from './helpers'

export async function runBrand(win: BrowserWindow, ctx: SuiteContext) {
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true)
  const check = async (name: string, expr: string) => {
    if (!(await waitUntil(() => js<boolean>(expr), 3000, 40))) throw Error('brand: ' + name)
    console.log('E2E_BRAND', name, 'ok')
  }
  // Rasterize resolved CSS colors so color-mix() and hex use the same sRGB path.
  const contrast = async (scheme: string) => {
    const ratios = await js<Record<string, number>>(`(() => {
      const paint = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
      const sample = document.createElement('span')
      document.body.append(sample)
      const luminance = key => {
        sample.style.color = 'var(--' + key + ')'
        paint.fillStyle = getComputedStyle(sample).color
        paint.fillRect(0, 0, 1, 1)
        const [r,g,b] = Array.from(paint.getImageData(0, 0, 1, 1).data).map(n => {
          const v = n / 255
          return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
        })
        return 0.05 + r * 0.2126 + g * 0.7152 + b * 0.0722
      }
      const ratios = {}
      for (const bg of ['bg','bg-deep','bg-inset']) {
        const base = luminance(bg)
        for (const fg of ['text','muted','key','danger','ember']) {
          const color = luminance(fg)
          ratios[fg + '/' + bg] = Math.max(base/color, color/base)
        }
      }
      sample.remove()
      return ratios
    })()`)
    const minimum = Math.min(...Object.values(ratios))
    console.log('E2E_BRAND contrast', scheme, minimum.toFixed(2))
    if (!(minimum >= 4.5)) throw Error(scheme + ' contrast ' + JSON.stringify(ratios))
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
  const before = ctx.inputCount()
  await check(
    'brand',
    "document.title === 'Felmux' && document.querySelector('.settings-logo').textContent === 'Felmux'"
  )
  await check(
    'small-marks',
    "document.querySelector('.settings-logo img')?.naturalWidth === 24 && document.querySelector('[data-key=nav-about] img')?.naturalWidth === 24"
  )
  await check('saved', "!!document.querySelector('.settings-save').textContent")
  await contrast('mocha')
  await js("window.__e2eScheme('darkTheme', 'builtin/felmux/nightfall')")
  await check(
    'nightfall',
    "getComputedStyle(document.querySelector('.sample')).backgroundColor === 'rgb(16, 23, 46)' && !!document.querySelector('.settings-save').textContent"
  )
  await contrast('nightfall')
  await snap('appearance-nightfall')
  const find = async (text: string) => {
    await js("document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'/',bubbles:true}))")
    await check('search-focus', "document.activeElement.matches('.settings-find input')")
    await typeChars(win, text)
    await check('search-options', "!!document.querySelector('#settings-matches [aria-selected=true]')")
  }
  await find('idle')
  await js(
    "document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Enter',isComposing:true,bubbles:true}))"
  )
  await check('ime', "document.activeElement.value === 'idle'")
  await pressKey(win, 'Escape')
  await check(
    'clear-search',
    "document.activeElement.matches('.settings-find input') && document.activeElement.value === ''"
  )
  for (let i = 0; i < 2; i++) {
    await find('idle')
    await pressKey(win, 'Enter')
    await check('jump', "!!document.activeElement.querySelector('[data-setting=idleMinutes]')")
  }
  await pressKey(win, 'Tab')
  await check(
    'edit',
    "document.activeElement.matches('[data-setting=idleMinutes]') && document.activeElement.value === '0'"
  )
  await click(appearance)
  await js("document.querySelector('[data-key=nav-appearance]').focus()")
  await find('fontsize')
  await pressKey(win, 'Enter')
  await check('font-row', "!!document.activeElement.querySelector('[data-setting=fontSize]')")
  await click('.stepper button:last-child')
  await check(
    'font-preview',
    `(() => {
    const sample = document.querySelector('.sample-lines')
    const input = document.querySelector('[data-setting=fontSize]')
    return getComputedStyle(sample).fontSize === '15px' && input.value === '15' &&
      sample.getBoundingClientRect().bottom < input.getBoundingClientRect().top &&
      sample.getBoundingClientRect().top > 0 && !!document.querySelector('.settings-save').textContent
  })()`
  )
  await snap('font-preview')
  if (ctx.inputCount() !== before) throw Error('brand: settings input reached terminal')
  // Block only this process's temporary file in the isolated E2E profile.
  const file = join(app.getPath('userData'), 'settings.json')
  const temp = file + '.' + process.pid + '.tmp'
  mkdirSync(temp)
  try {
    await js("window.__e2eTheme('light')")
    await check(
      'rollback',
      "!!document.querySelector('.settings-error') && document.documentElement.dataset.theme === 'dark'"
    )
    if (JSON.parse(readFileSync(file, 'utf8')).theme !== 'dark')
      throw Error('brand: failed save changed disk')
  } finally {
    rmdirSync(temp)
  }
  await click('.settings-error button')
  await check(
    'retry',
    "!!document.querySelector('.settings-save').textContent && document.documentElement.dataset.theme === 'light'"
  )
  const saved = JSON.parse(readFileSync(file, 'utf8'))
  if (saved.theme !== 'light' || saved.fontSize !== 15 || saved.darkTheme !== 'builtin/felmux/nightfall')
    throw Error('brand: retry did not persist the previewed state')
  await contrast('latte')
  await js("window.__e2eScheme('lightTheme', 'builtin/felmux/daybreak')")
  await check(
    'daybreak',
    "getComputedStyle(document.querySelector('.sample')).backgroundColor === 'rgb(245, 248, 253)'"
  )
  await click(appearance)
  await contrast('daybreak')
  await snap('appearance-daybreak')
  await js("window.__e2eTheme('dark')")
  await check('dark-again', "document.documentElement.dataset.theme === 'dark'")
  await click(about)
  await check(
    'version',
    "document.querySelector('.about-info')?.textContent.includes(" +
      JSON.stringify(__APP_VERSION__) +
      ") && document.querySelector('.brand-mark img').naturalWidth === 512"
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
  await click('[data-key=nav-plugins]')
  await check(
    'narrow-plugins',
    `(()=>{
    const panel = document.querySelector('.settings-panel')
    return !!panel.querySelector('.plugin-query') && panel.scrollWidth <= panel.clientWidth &&
      Array.from(panel.querySelectorAll('.plugin-btn, .plugin-enable')).every(el=>el.getBoundingClientRect().right <= innerWidth)
  })()`
  )
  await snap('narrow-plugins')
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
  if (ctx.argvHas('--e2e-settings-cycles')) {
    // Compare closed pages after collection. Chromium can retain uncollected
    // nodes and backing stores for several seconds during rapid toggling.
    debug.attach('1.3')
    try {
      const counters = async () => {
        await delay(250)
        await debug.sendCommand('HeapProfiler.collectGarbage')
        const { documents, nodes, jsEventListeners } = await debug.sendCommand('Memory.getDOMCounters')
        const { usedSize } = await debug.sendCommand('Runtime.getHeapUsage')
        return { documents, nodes, jsEventListeners, usedSize }
      }
      const baseline = await counters()
      const inputs = ctx.inputCount()
      const samples = []
      for (let i = 1; i <= 50; i++) {
        await js('window.__e2eSettings(true)')
        if (!(await waitUntil(() => js<boolean>("!!document.querySelector('.settings .sample')"), 3000, 20)))
          throw Error('brand: failed to open settings on cycle ' + i)
        await pressKey(win, 'Escape')
        if (
          !(await waitUntil(
            () =>
              js<boolean>(
                "!document.querySelector('.settings') && !!document.activeElement.closest('.xterm')"
              ),
            3000,
            20
          ))
        )
          throw Error('brand: lost terminal focus on cycle ' + i)
        if (i % 10 === 0) samples.push(await counters())
      }
      console.log('E2E_SETTINGS_CYCLES', JSON.stringify({ baseline, samples }))
      const end = samples[samples.length - 1]
      // Allow incidental changes in the live terminal. A listener or a whole
      // Settings DOM tree leaked on every mount will exceed these bounds.
      if (
        end.documents > baseline.documents ||
        end.jsEventListeners - baseline.jsEventListeners >= 50 ||
        end.nodes - baseline.nodes >= 500 ||
        ctx.inputCount() !== inputs
      )
        throw Error('brand: retained settings or input leak')
    } finally {
      debug.detach()
    }
  }
  console.log('E2E_BRAND_RESULT ok')
  if (ctx.argvHas('--e2e-quit')) {
    await ctx.backend.dispose()
    app.exit(0)
  }
}
