import { app, BrowserWindow } from 'electron'
import { randomUUID } from 'crypto'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { SuiteContext } from './context'
import { hardwareMatches, terminalRenderer, delay, argvFlag, waitUntil, pressKey, argvHas } from './helpers'

// ── GPU 渲染回归（--e2e-webgl 常规 / --e2e-webgl-fallback 回退）──
// 判据：WebGL 渲染器的主 canvas（无类名，上下文创建成功后才入 DOM）在
// .xterm-screen 下可查到；addon 的 link 层 canvas（xterm-link-layer）在更早的
// 构造期插入、失败路径会残留，判据用 :not() 排除。常规模式（GPU 可用）：默认
// 开启生效、设置开关即时切换且不重建终端实例、新建终端跟随、字号/主题变化的
// 重绘路径不丢渲染器；回退模式在启动早期禁用 WebGL，确定性触发创建失败 →
// 全部 DOM + 层残留清扫 + 功能完好

interface RenderEntry {
  id: string
  canvas: boolean
}

export async function runWebglSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string) => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const outDir = argvFlag('--e2e-out') ?? join(app.getPath('userData'), 'e2e')
  mkdirSync(outDir, { recursive: true })
  const snap = async (name: string) => {
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    console.log(`E2E_SNAP ${name}`)
  }
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_WEBGL ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const renderState = () => js<RenderEntry[]>('window.__e2eRenderState()')
  const allCanvas = async () => (await renderState()).every((e) => e.canvas)
  const noCanvas = async () => (await renderState()).every((e) => !e.canvas)
  const paneHas = (idx: number, sub: string) =>
    json<boolean>(`window.__e2ePaneHas(${idx}, ${JSON.stringify(sub)})`)
  const startTabs = async (n: number) => {
    await js(`window.__e2eStart(${n})`)
    await waitUntil(
      async () => await json<boolean>(`window.__e2e && window.__e2e.done && window.__e2e.created >= ${n}`),
      60000
    )
  }
  // 在最后一个终端打 echo 标记并等回显到达（__e2eStart 后焦点/activeId 都在最后一个）
  const echo = async (tag: string) => {
    const marker = `${tag}_${randomUUID().slice(0, 8)}`
    await js(`window.__e2ePaste(${JSON.stringify(`echo ${marker}`)})`)
    await delay(600)
    return marker
  }
  // 设置页「终端」节开关 GPU（同 palette 套件的 setViaSettingsPage 模式）
  const setGpu = async (on: boolean, name = 'gpuRendering'): Promise<boolean> => {
    await js('window.__e2eSettings && window.__e2eSettings(true)')
    await delay(300)
    await js(`document.querySelectorAll('.settings-nav-item')[1]?.click()`)
    await delay(200)
    const ok = await js<boolean>(
      `(() => { const cb = document.querySelector('[data-setting="${name}"]'); ` +
        `if (!cb) return false; if (cb.checked !== ${on}) cb.click(); return cb.checked === ${on} })()`
    )
    await delay(250)
    await js('window.__e2eSettings && window.__e2eSettings(false)')
    await delay(150)
    return ok
  }

  // 回退模式：WebGL 被禁用，addon 创建必走 catch → 全部 DOM 渲染、输入输出完好
  if (argvHas('--e2e-webgl-fallback')) {
    await startTabs(1)
    check('fallback-request', await setGpu(false, 'gpuOnDemand'))
    const rs = await renderState()
    check('fallback-no-canvas', rs.length >= 2 && rs.every((e) => !e.canvas), JSON.stringify(rs))
    const marker = await echo('WGLF')
    check('fallback-echo-ok', await paneHas(1, marker))
    // 失败路径的层残留必须被清扫（DOM 渲染器元素内不应有任何 canvas），且反复
    // 开关 GPU（每次都重试失败）不会越积越多
    const residue = async () =>
      (await js<number>('document.querySelectorAll(".term-mount canvas").length')) === 0
    check('fallback-no-residue', await residue())
    const toggled = (await setGpu(false)) && (await setGpu(true)) && (await delay(300), await residue())
    check('fallback-toggle-still-clean', toggled)
    await snap('01-fallback-dom')
    const fbOk = !results.some((r) => r.startsWith('FAIL:'))
    console.log('E2E_WEBGL_RESULT ' + JSON.stringify({ ok: fbOk, mode: 'fallback', results }))
    if (argvHas('--e2e-quit')) {
      await backend.dispose()
      app.exit(fbOk ? 0 : 1)
    }
    return
  }

  // ── 常规模式 ──
  const prev = await js<{ gpuRendering: boolean; gpuOnDemand: boolean; theme: string; fontSize: number }>(
    'window.api.getSettings()'
  )

  // 1) 默认轻量显示，快速输出、回看和备用屏幕按需升级。
  await startTabs(1)
  const idle = await renderState()
  check('quiet-shell', prev.gpuOnDemand && idle.length === 2 && (await noCanvas()))
  const promoted = () =>
    waitUntil(async () => {
      const panes = await renderState()
      return panes[0]?.id === idle[0].id && !panes[0].canvas && panes[1]?.id === idle[1].id && panes[1].canvas
    }, 5000)
  backend.write(idle[1].id, 'seq 1 160; echo GPU_$((40+2))\r')
  check('output-promotes', (await promoted()) && (await paneHas(1, 'GPU_42')))
  const renderer = await terminalRenderer(win)
  console.log('E2E_WEBGL_RENDERER', renderer || 'unknown')
  const expected = argvFlag('--e2e-gpu-vendor')
  const software = /swiftshader|llvmpipe|softpipe/i.test(renderer)
  if (expected) {
    check('hardware-vendor', hardwareMatches(renderer, expected))
    await js('window.__e2eReadHistory(true)')
    await delay(350)
    check('hardware-history', await promoted())
    await js('window.__e2eReadHistory(false)')
  }
  if (software || argvFlag('--use-angle') === 'swiftshader') {
    await js('window.__e2eReadHistory(true)')
    check('software-history-dom', await waitUntil(noCanvas, 4000))
    await js('window.__e2eReadHistory(false)')
    // Returning to a quiet prompt must not recreate software WebGL in the
    // middle of a tab switch. A new burst still requires acceleration.
    await delay(400)
    check('software-history-idle', (await noCanvas()) && (await paneHas(1, 'GPU_42')))
    backend.write(idle[1].id, 'seq 1 32; echo AGAIN_$((40+2))\r')
    check('software-burst-return', (await promoted()) && (await paneHas(1, 'AGAIN_42')))
    await pressKey(win, 'Tab', ['ctrl'])
    check('software-hidden-release', await waitUntil(noCanvas, 3000))
    await pressKey(win, 'Tab', ['ctrl'])
    await delay(400)
    check('software-switch-idle', (await noCanvas()) && (await paneHas(1, 'AGAIN_42')))
  }
  check('pause-acceleration', (await setGpu(false)) && (await noCanvas()))
  check('quiet-again', (await setGpu(true)) && (await noCanvas()))
  await js('window.__e2eScrollTimes()')
  if (software) {
    await delay(350)
    check('software-history-stays-light', await noCanvas())
  } else check('scroll-promotes', await promoted())
  check('reset-demand', (await setGpu(false)) && (await setGpu(true)) && (await noCanvas()))
  backend.write(idle[1].id, "printf '\\033[?1049h'\r")
  check('alternate-promotes', await promoted())
  if (software) {
    await delay(1750)
    check(
      'software-alternate-retained',
      (await renderState()).some((pane) => pane.canvas)
    )
  }
  backend.write(idle[1].id, "printf '\\033[?1049l'; echo RESTORED_$((6*7))\r")
  check(
    'preserve-output',
    (await waitUntil(() => paneHas(1, 'RESTORED_42'), 4000)) && (await paneHas(1, 'GPU_42'))
  )
  if (software) {
    check('software-normal-idle-release', await waitUntil(noCanvas, 4500))
    check('software-idle-keeps-text', await paneHas(1, 'RESTORED_42'))
  }
  // 原有主动加速路径仍可切换，继续覆盖开关、同屏预算和回收。
  check('eager-mode', (await setGpu(false, 'gpuOnDemand')) && (await waitUntil(allCanvas, 4000)))
  const rs0 = await renderState()
  check('webgl-active', rs0.length >= 2 && rs0.every((e) => e.canvas), JSON.stringify(rs0))
  const m1 = await echo('WGL1')
  check('webgl-echo-ok', await paneHas(1, m1))
  await snap('01-webgl-active')

  // 2) 设置关 → 同一批终端实例（id 不变，验证不重建）即时回 DOM，输入仍通
  const ids0 = (await renderState()).map((e) => e.id).join(',')
  check('toggle-off-dom', (await setGpu(false)) && (await noCanvas()))
  const ids1 = (await renderState()).map((e) => e.id).join(',')
  check('toggle-keeps-instances', ids0 === ids1, `${ids0} -> ${ids1}`)
  const m2 = await echo('WGL2')
  check('dom-echo-ok', await paneHas(1, m2))

  // 3) 设置开 → canvas 回到全部终端
  check('toggle-on-webgl', (await setGpu(true)) && (await allCanvas()))

  // 4) 之后新建的终端跟随 WebGL
  await startTabs(1)
  const rs2 = await renderState()
  check('new-tab-webgl', rs2.length >= 3 && rs2.every((e) => e.canvas), JSON.stringify(rs2))

  // 5) WebGL 激活下改字号（字形纹理图集重建）与切主题（调色板重传）：
  //    外观节的步进器/下拉走真实 onChange → applySettings，重绘后渲染器不丢
  await js('window.__e2eSettings && window.__e2eSettings(true)')
  await delay(300)
  const fontOk = await js<boolean>(
    `(() => { const inp = document.querySelector('[data-setting=fontSize]'); if (!inp) return false; inp.focus(); ` +
      `const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set; ` +
      `setter?.call(inp, '16'); inp.dispatchEvent(new Event('input', { bubbles: true })); ` +
      `inp.blur(); return true })()`
  )
  await delay(400)
  const themeOk = await js<boolean>('window.__e2eTheme && window.__e2eTheme("light")')
  await delay(400)
  const themeNow = await js<string>('document.documentElement.dataset.theme')
  check(
    'restyle-keeps-webgl',
    fontOk &&
      themeOk &&
      themeNow === 'light' &&
      (await js<boolean>('window.api.getSettings().then(s => s.fontSize === 16)')) &&
      (await allCanvas()),
    `fontOk=${fontOk} themeOk=${themeOk} dataset=${themeNow}`
  )
  await snap('02-webgl-restyled')
  await js('window.__e2eSettings && window.__e2eSettings(false)')
  await delay(150)

  // 6) 六个标签再分屏，确认预算按窗格计算，焦点和同屏窗格都保留 GPU。
  await startTabs(3)
  await pressKey(win, 'D', ['ctrl', 'shift'])
  check(
    'split-budget',
    await waitUntil(async () => {
      const state = await renderState()
      const visible = await js<string[]>(
        'window.__e2eSplitState().panes.filter(p => p.visible).map(p => p.id)'
      )
      const gpu = state.filter((e) => e.canvas).map((e) => e.id)
      return (
        state.length === 7 &&
        visible.length === 2 &&
        gpu.length === 6 &&
        visible.every((id) => gpu.includes(id))
      )
    }, 6000)
  )

  // 7) 大工作区切回旧分屏时两块可见窗格都应恢复加速，后台只多保留一个。
  await startTabs(3)
  const visibleBudget = (count: number) =>
    waitUntil(async () => {
      const state = await renderState()
      const visible = await js<string[]>(
        'window.__e2eSplitState().panes.filter(p => p.visible).map(p => p.id)'
      )
      const gpu = state.filter((e) => e.canvas).map((e) => e.id)
      return (
        state.length === 10 &&
        visible.length === count &&
        gpu.length <= count + 1 &&
        visible.every((id) => gpu.includes(id))
      )
    }, 6000)
  check('large-workspace', await visibleBudget(1))
  const before = (await renderState()).map((e) => e.id).join(',')
  const marker = await echo('WGL3')
  await js("document.querySelectorAll('.tab')[5].click()")
  check('reactivate-split', await visibleBudget(2))
  // Evict the previous tab, then check both its history and fresh input.
  await js("document.querySelectorAll('.tab')[0].click()")
  check('evict-hidden', await visibleBudget(1))
  await js("document.querySelectorAll('.tab')[8].click()")
  check('return-to-tab', await visibleBudget(1))
  const after = (await renderState()).map((e) => e.id).join(',')
  check('preserve-session', before === after && (await paneHas(9, marker)))
  check('reactivated-echo', await paneHas(9, await echo('WGL4')))

  // 8) 还原（字号/主题/GPU 走 IPC 直写主进程；进程即将退出，渲染层内存态无需跟随）
  await js(
    `window.api.setSettings({ gpuRendering: ${prev.gpuRendering}, gpuOnDemand: ${prev.gpuOnDemand}, fontSize: ${prev.fontSize}, ` +
      `theme: '${prev.theme}' })`
  )
  const final = await js<{ gpuRendering: boolean; gpuOnDemand: boolean; theme: string; fontSize: number }>(
    'window.api.getSettings()'
  )
  check(
    'settings-restored',
    final.gpuRendering === prev.gpuRendering &&
      final.gpuOnDemand === prev.gpuOnDemand &&
      final.theme === prev.theme &&
      final.fontSize === prev.fontSize,
    JSON.stringify({ final, prev })
  )

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_WEBGL_RESULT ' + JSON.stringify({ ok: allOk, mode: 'normal', results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}
