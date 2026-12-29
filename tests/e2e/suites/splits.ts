import { app, BrowserWindow, screen } from 'electron'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { SuiteContext } from './context'
import { delay, argvFlag, waitUntil, typeChars, pressKey, argvHas } from './helpers'

// ── 分屏回归（--e2e-splits）：真实输入管线覆盖 Ctrl+Shift+D/E 分屏（含嵌套）、
// tmux 权威几何与 xterm 实测 cols 的一致性、新 pane 获焦、Ctrl+Alt+方向导航、
// 点击切焦点、输入精确落点、Ctrl+Shift+W 关 pane 的分级语义（多 pane 关 pane /
// 单 pane 关标签 / 固定标签守卫）、把手拖拽 resize、关标签级联清理 ──

interface SplitPaneInfo {
  id: string
  active: boolean
  visible: boolean
  zoomed: boolean
  left: number
  top: number
  w: number
  h: number
  cols: number
  rows: number
}

interface SplitGripInfo {
  dir: string
  target: string
  x: number
  y: number
}

interface SplitState {
  panes: SplitPaneInfo[]
  grips: SplitGripInfo[]
  viewW: number
  viewH: number
  zoomBadge: boolean
}

export async function runSplitsSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string) => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_SPLITS ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const outDir = argvFlag('--e2e-out') ?? join(app.getPath('userData'), 'e2e')
  mkdirSync(outDir, { recursive: true })
  const snap = async (name: string) => {
    if (process.env.TERM_MGR_SKIP_SNAPSHOTS === '1') return
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `splits-${name}.png`), img.toPNG())
    console.log(`E2E_SNAP splits-${name}`)
  }
  const split = (): Promise<SplitState> => json<SplitState>('window.__e2eSplitState()')
  const tabsCount = () => json<number>('document.querySelectorAll(".tab").length')
  const paneHas = (paneId: string, sub: string) =>
    json<boolean>(
      `window.__e2ePaneHas(window.__e2eIds().indexOf(${JSON.stringify(paneId)}), ${JSON.stringify(sub)})`
    )

  await js('window.__e2eStart(1)')
  await waitUntil(
    async () => await json<boolean>('window.__e2e && window.__e2e.done && window.__e2e.created >= 1'),
    60000
  )

  console.log(
    'E2E_DISPLAYS',
    JSON.stringify(
      screen.getAllDisplays().map((d) => ({
        width: d.bounds.width,
        height: d.bounds.height,
        scale: d.scaleFactor
      }))
    )
  )
  // 0) 初始单 pane 满铺（term:panes 已到：cols 为真实值而非兜底 -1）
  const s0 = await split()
  check('seed-single', s0.panes.length === 1 && s0.panes[0]!.cols > 40, JSON.stringify(s0.panes))

  // FitAddon 调整 xterm 后，PaneLayout 应将新尺寸送给 tmux。只看 DOM 宽度会漏掉失效的 resize。
  const [width, height] = win.getContentSize()
  const seed = s0.panes[0]!
  const shrink = width > 900 && height > 600
  const checkFit = async (restore: boolean) => {
    let detail = ''
    const fitted = await waitUntil(
      async () => {
        const pane = (await split()).panes[0]
        if (!pane?.visible || pane.id !== seed.id) return false
        const layout = (await backend.paneIndex()).find((p) => p.id === seed.id)?.layout
        const size = layout?.match(/^[^,]+,(\d+)x(\d+),/)
        detail = `xterm=${pane.cols}x${pane.rows} tmux=${layout}`
        if (!size || Number(size[1]) !== pane.cols || Number(size[2]) !== pane.rows) return false
        if (restore) return pane.cols === seed.cols && pane.rows === seed.rows
        return shrink
          ? pane.cols < seed.cols && pane.rows < seed.rows
          : pane.cols > seed.cols && pane.rows > seed.rows
      },
      5000,
      100
    )
    check(restore ? 'fit-window-restore' : 'fit-window-resize', fitted, detail)
  }
  win.setContentSize(shrink ? 720 : width + 200, shrink ? 480 : height + 120)
  await checkFit(false)
  win.setContentSize(width, height)
  await checkFit(true)

  // 1) Ctrl+Shift+D 左右分屏：2 pane、新 pane 获焦、左右几何、把手在位
  await pressKey(win, 'D', ['ctrl', 'shift'])
  const okSplitH = await waitUntil(
    async () => {
      const { panes } = await split()
      return panes.length === 2 && panes[0].cols < s0.panes[0].cols && panes[1].cols > 0
    },
    8000,
    100
  )
  const s1 = await split()
  check('split-h-count', s1.panes.length === 2)
  check(
    'split-h-focus-new',
    okSplitH && s1.panes.filter((p) => p.active).length === 1 && s1.panes[1]!.active,
    JSON.stringify(s1.panes.map((p) => p.active))
  )
  check(
    'split-h-geom',
    s1.panes[0]!.left === 0 && s1.panes[1]!.left >= s1.panes[0]!.w && s1.panes[1]!.top === 0,
    JSON.stringify(s1.panes.map((p) => [p.left, p.top, p.w]))
  )
  // tmux 几何与 xterm 实测一致：两 pane 的 cols 之和 + 1 分隔缝 ≈ 原单 pane cols
  check(
    'split-h-cols-authoritative',
    s1.panes[0]!.cols + s1.panes[1]!.cols + 1 >= s0.panes[0]!.cols - 2 &&
      s1.panes[0]!.cols + s1.panes[1]!.cols + 1 <= s0.panes[0]!.cols,
    `${s1.panes[0]!.cols}+${s1.panes[1]!.cols}+1 vs ${s0.panes[0]!.cols}`
  )
  check(
    'split-h-grip',
    s1.grips.some((g) => g.dir === 'v'),
    JSON.stringify(s1.grips)
  )
  await snap('h')

  // 2) 输入精确落到新 pane（右），不泄漏到左 pane
  await typeChars(win, 'spmk1')
  await delay(600)
  const rightId = s1.panes[1]!.id
  const leftId = s1.panes[0]!.id
  check('input-new-pane', await paneHas(rightId, 'spmk1'))
  check('input-no-leak', !(await paneHas(leftId, 'spmk1')))

  // 3) Ctrl+Shift+E 嵌套：右列上下再分 → 3 pane
  await pressKey(win, 'E', ['ctrl', 'shift'])
  const okSplitV = await waitUntil(async () => (await split()).panes.length === 3, 8000)
  const s2 = await split()
  check('split-v-count', s2.panes.length === 3)
  const rightCol = s2.panes.filter((p) => p.left > 0)
  check(
    'split-v-geom',
    okSplitV &&
      rightCol.length === 2 &&
      rightCol[0]!.left === rightCol[1]!.left &&
      rightCol[1]!.top > rightCol[0]!.top,
    JSON.stringify(s2.panes.map((p) => [p.left, p.top]))
  )
  check(
    'split-v-focus-new',
    s2.panes.filter((p) => p.active).length === 1 &&
      s2.panes.find((p) => p.active)!.top === Math.max(...s2.panes.map((p) => p.top)),
    ''
  )
  await snap('v')

  // 4) 从右下窗格导航回左列
  await pressKey(win, 'ArrowLeft', ['ctrl', 'alt'])
  await delay(300)
  const s3 = await split()
  check(
    'nav-left',
    s3.panes.length === 3 && s3.panes.find((p) => p.active)?.left === 0,
    JSON.stringify(s3.panes.map((p) => [p.left, p.active]))
  )

  // 5) 点击右下 pane 聚焦（pane-box 的 mousedown → App 切活跃 pane）
  const target = s3.panes.find((p) => p.left > 0 && p.top > 0)!
  await win.webContents.sendInputEvent({
    type: 'mouseDown',
    x: Math.round(target.left + target.w / 2),
    y: Math.round(target.top + target.h / 2),
    button: 'left',
    clickCount: 1
  })
  await win.webContents.sendInputEvent({
    type: 'mouseUp',
    x: Math.round(target.left + target.w / 2),
    y: Math.round(target.top + target.h / 2),
    button: 'left',
    clickCount: 1
  })
  await delay(400)
  const s4 = await split()
  check('click-focus', s4.panes.find((p) => p.active)?.id === target.id)

  // 6) 拖拽把手 resize（此时是 3 pane：左列全高 + 右列上下两块，水平缝在右列
  //    之间）：缝下移 → 上 pane 行数增、下 pane 行数减，总行数守恒
  const grip = s4.grips.find((g) => g.dir === 'h')
  const beforeRows = s4.panes.map((p) => p.rows)
  if (grip) {
    const rowCount = async () => (await split()).panes.find((p) => p.id === target.id)?.rows
    const initialRows = await rowCount()
    const inputBefore = ctx.inputCount()
    await js("document.querySelector('[data-grip=h]').focus()")
    await pressKey(win, 'ArrowDown')
    check('keyboard-resize', await waitUntil(async () => (await rowCount()) === initialRows! - 1, 3000))
    await pressKey(win, 'ArrowUp')
    check('keyboard-restore', await waitUntil(async () => (await rowCount()) === initialRows, 3000))
    await pressKey(win, 'Escape')
    check(
      'keyboard-focus',
      await waitUntil(
        () => js<boolean>("document.activeElement.matches('.pane-box.active .xterm-helper-textarea')"),
        2000,
        50
      )
    )
    await win.webContents.sendInputEvent({
      type: 'mouseDown',
      x: grip.x,
      y: grip.y,
      button: 'left',
      clickCount: 1
    })
    await win.webContents.sendInputEvent({ type: 'mouseMove', x: grip.x, y: grip.y + 50, button: 'left' })
    check(
      'drag-preview',
      await waitUntil(
        () => js<boolean>("!!document.querySelector('.pane-dragline')?.textContent.includes('×')"),
        2000
      )
    )
    await pressKey(win, 'Escape')
    await win.webContents.sendInputEvent({
      type: 'mouseUp',
      x: grip.x,
      y: grip.y + 50,
      button: 'left',
      clickCount: 1
    })
    await delay(220)
    check(
      'cancel-keeps-size',
      (await rowCount()) === initialRows && (await js<boolean>("!document.querySelector('.pane-dragline')"))
    )
    check('resize-no-input', ctx.inputCount() === inputBefore)
    await win.webContents.sendInputEvent({
      type: 'mouseDown',
      x: grip.x,
      y: grip.y,
      button: 'left',
      clickCount: 1
    })
    await win.webContents.sendInputEvent({ type: 'mouseMove', x: grip.x, y: grip.y + 40, button: 'left' })
    await delay(120)
    await win.webContents.sendInputEvent({ type: 'mouseMove', x: grip.x, y: grip.y + 90, button: 'left' })
    await delay(120)
    await win.webContents.sendInputEvent({
      type: 'mouseUp',
      x: grip.x,
      y: grip.y + 90,
      button: 'left',
      clickCount: 1
    })
  }
  const gripOk = await waitUntil(
    async () => {
      const s = await split()
      return s.panes.some((p, i) => Math.abs(p.rows - beforeRows[i]!) >= 2)
    },
    8000,
    400
  )
  const s6 = await split()
  check('grip-drag', !!grip && gripOk, JSON.stringify({ beforeRows, after: s6.panes.map((p) => p.rows) }))
  check(
    'grip-conservation',
    Math.abs(s6.panes.reduce((a, p) => a + p.rows, 0) - beforeRows.reduce((a, b) => a + b, 0)) <= 1,
    JSON.stringify(s6.panes.map((p) => p.rows))
  )
  await snap('grip')

  // 7) Ctrl+Shift+W 关活跃 pane（点击后焦点在右下）：3 → 2；右列下块死亡，
  //    上块拉伸补位。渲染层本地先行除名（立即变 2），行数增长要等后端
  //    %layout-change → list-panes 权威刷新（约 150ms 防抖 + 往返）
  await pressKey(win, 'W', ['ctrl', 'shift'])
  const okClose = await waitUntil(async () => (await split()).panes.length === 2, 8000)
  const grew = await waitUntil(
    async () => {
      const s = await split()
      return s.panes.some((p5) => {
        const before = s6.panes.find((p) => p.id === p5.id)
        return before && p5.rows > before.rows
      })
    },
    8000,
    400
  )
  const s5 = await split()
  check('close-pane-count', s5.panes.length === 2)
  check(
    'close-pane-collapse',
    okClose && grew,
    JSON.stringify({ before: s6.panes.map((p) => p.rows), after: s5.panes.map((p) => p.rows) })
  )
  check(
    'close-pane-focus',
    s5.panes.some((p) => p.active)
  )

  // 8) 关到单 pane 后 Ctrl+Shift+W = 关标签（回归原语义）；渲染实例数同步收敛
  const termsBefore = await json<number>('window.__e2eIds().length')
  await pressKey(win, 'W', ['ctrl', 'shift'])
  await waitUntil(async () => (await split()).panes.length === 1, 8000)
  const tabsBefore = await tabsCount()
  await pressKey(win, 'W', ['ctrl', 'shift'])
  const tabClosed = await waitUntil(async () => (await tabsCount()) === tabsBefore - 1, 8000)
  check('close-last-closes-tab', tabClosed)
  const termsAfter = await json<number>('window.__e2eIds().length')
  check(
    'tab-close-cascade',
    termsAfter === termsBefore - 2, // 该 tab 的 2 个 pane 实例全部注销
    `terms ${termsBefore} -> ${termsAfter}`
  )

  // 9) 固定标签守卫：pin 活跃标签后分 2 pane，Ctrl+Shift+W 仍关 pane（固定保护
  //    的是标签不丢），关到剩 1 个 pane 后再按不再关标签
  const curTabs = await tabsCount()
  const activeIdx = await json<number>(
    `[...document.querySelectorAll('.tab')].findIndex((t) => t.classList.contains('active'))`
  )
  await js(`window.__e2eTabMenu && window.__e2eTabMenu(${activeIdx}, 'pin')`)
  await delay(400)
  await pressKey(win, 'D', ['ctrl', 'shift'])
  await waitUntil(async () => (await split()).panes.length === 2, 8000)
  await pressKey(win, 'W', ['ctrl', 'shift'])
  const paneClosed = await waitUntil(async () => (await split()).panes.length === 1, 8000)
  check('pinned-pane-close', paneClosed)
  await pressKey(win, 'W', ['ctrl', 'shift'])
  await delay(800)
  check('pinned-tab-guard', (await tabsCount()) === curTabs, `tabs ${curTabs}`)
  // 还原 pin（key 恒为 'pin'，label 随状态翻转为取消固定）。pin 会把标签挪到
  // 固定块头部，DOM 下标已变，重新按活跃态定位
  const activeIdx2 = await json<number>(
    `[...document.querySelectorAll('.tab')].findIndex((t) => t.classList.contains('active'))`
  )
  await js(`window.__e2eTabMenu && window.__e2eTabMenu(${activeIdx2}, 'pin')`)
  await delay(300)

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_SPLITS_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}

// ── 窗格放大回归（--e2e-zoom）：Ctrl+Shift+Enter 的 toggle 通路（TermView 拦截）、
// 满铺几何与输入落点、焦点保持、切标签往返保持放大态、退出还原原布局、
// Ctrl+Alt+方向导航自动退出放大（tmux select-pane 语义）、放大态关 pane 降级、
// 单 pane 守卫 ──

export async function runZoomSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string) => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_ZOOM ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const outDir = argvFlag('--e2e-out') ?? join(app.getPath('userData'), 'e2e')
  mkdirSync(outDir, { recursive: true })
  const snap = async (name: string) => {
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `zoom-${name}.png`), img.toPNG())
    console.log(`E2E_SNAP zoom-${name}`)
  }
  const split = (): Promise<SplitState> => json<SplitState>('window.__e2eSplitState()')
  const tabsCount = () => json<number>('document.querySelectorAll(".tab").length')
  const paneHas = (paneId: string, sub: string) =>
    json<boolean>(
      `window.__e2ePaneHas(window.__e2eIds().indexOf(${JSON.stringify(paneId)}), ${JSON.stringify(sub)})`
    )
  const inputState = (): Promise<{ focused: number; visibleCount: number }> =>
    json<{ focused: number; visibleCount: number }>('window.__e2eInputState()')
  const paneIdx = async (paneId: string) =>
    json<number>(`window.__e2eIds().indexOf(${JSON.stringify(paneId)})`)

  await js('window.__e2eStart(1)')
  await waitUntil(
    async () => await json<boolean>('window.__e2e && window.__e2e.done && window.__e2e.created >= 1'),
    60000
  )

  // 0) 分屏出双 pane 基线（记录未 zoom 几何供还原断言）
  await pressKey(win, 'D', ['ctrl', 'shift'])
  await waitUntil(async () => (await split()).panes.length === 2, 8000)
  const s0 = await split()
  const leftId = s0.panes[0]!.id
  const rightId = s0.panes[1]!.id
  check(
    'seed-split',
    s0.panes.length === 2 && s0.panes.every((p) => p.visible),
    JSON.stringify(s0.panes.map((p) => p.visible))
  )
  const beforeCols = s0.panes.map((p) => p.cols)

  // 1) Ctrl+Shift+Enter 放大：只留被放大 pane 可见（其余保活隐藏）、带 zoom 标记
  //    且恰为活跃 pane
  await pressKey(win, 'Enter', ['ctrl', 'shift'])
  const zoomed = await waitUntil(
    async () => {
      const s = await split()
      return s.panes.length === 2 && s.panes.filter((p) => p.visible).length === 1
    },
    8000,
    300
  )
  const s1 = await split()
  const zPane = s1.panes.find((p) => p.zoomed)
  check(
    'zoom-toggle',
    zoomed &&
      !!zPane &&
      zPane.id === rightId &&
      zPane.active &&
      zPane.visible &&
      s1.grips.length === 0 &&
      s1.zoomBadge,
    JSON.stringify(s1.panes.map((p) => [p.zoomed, p.active, p.visible]))
  )

  // 2) 满铺几何：zoomed pane 铺满容器（tmux 侧它就是 window 总尺寸）
  check(
    'zoom-geom-full',
    !!zPane &&
      zPane.left === 0 &&
      zPane.top === 0 &&
      Math.abs(zPane.w - s1.viewW) <= 2 &&
      Math.abs(zPane.h - s1.viewH) <= 2,
    `pane ${zPane?.w}x${zPane?.h} vs view ${s1.viewW}x${s1.viewH}`
  )
  await snap('zoomed')

  // 3) 输入到达被放大 pane，不泄漏到隐藏 pane
  await typeChars(win, 'zmk1')
  await delay(600)
  check('zoom-input', await paneHas(rightId, 'zmk1'))
  check('zoom-no-leak', !(await paneHas(leftId, 'zmk1')))

  // 4) 焦点保持在被放大 pane（布局重排不重挂载，输入焦点不漂移）
  const st = await inputState()
  check('zoom-focus-kept', st.focused === (await paneIdx(rightId)), JSON.stringify(st))

  // 5) 切标签往返：放大态保持（zoom 存于 tmux，随 tab 显隐不丢）
  await pressKey(win, 'Tab', ['ctrl'])
  await delay(400)
  await pressKey(win, 'Tab', ['ctrl'])
  const still = await waitUntil(
    async () => {
      const s = await split()
      return (
        s.panes.length === 2 &&
        s.panes.filter((p) => p.visible).length === 1 &&
        s.panes.find((p) => p.zoomed)?.id === rightId
      )
    },
    8000,
    300
  )
  check('zoom-tab-switch-keep', still)

  // 6) 再按 Ctrl+Shift+Enter 退出放大：双 pane 可见、几何还原到放大前
  await pressKey(win, 'Enter', ['ctrl', 'shift'])
  const unzoomed = await waitUntil(
    async () => {
      const s = await split()
      return s.panes.length === 2 && s.panes.every((p) => p.visible) && !s.panes.some((p) => p.zoomed)
    },
    8000,
    300
  )
  const s2 = await split()
  check(
    'zoom-unzoom-restore',
    unzoomed &&
      !s2.zoomBadge &&
      s2.panes.every((p, i) => Math.abs(p.cols - beforeCols[i]!) <= 1) &&
      s2.grips.some((g) => g.dir === 'v'),
    JSON.stringify({ before: beforeCols, after: s2.panes.map((p) => p.cols) })
  )

  // 7) 重新放大后 Ctrl+Alt+Left 导航：tmux select-pane 其它 pane 自动退出放大
  //    （快照几何算目标 = 左 pane），焦点随之迁移。被放大的是右 pane（分屏后
  //    新 pane 活跃），向左有邻居
  await pressKey(win, 'Enter', ['ctrl', 'shift'])
  await waitUntil(
    async () => {
      const s = await split()
      return s.panes.filter((p) => p.visible).length === 1 && s.panes.some((p) => p.zoomed)
    },
    8000,
    300
  )
  await pressKey(win, 'ArrowLeft', ['ctrl', 'alt'])
  const navOk = await waitUntil(
    async () => {
      const s = await split()
      return s.panes.length === 2 && s.panes.every((p) => p.visible) && !s.panes.some((p) => p.zoomed)
    },
    8000,
    300
  )
  const s3 = await split()
  check(
    'zoom-nav-unzooms',
    navOk && s3.panes.find((p) => p.active)?.id === leftId,
    JSON.stringify(s3.panes.map((p) => [p.active, p.visible]))
  )

  // 8) 放大态下 Ctrl+Shift+W：关的是被放大 pane（导航后活跃 = 左 pane），标签
  //    存活回到单 pane（active 边框按单 pane 规则熄灭，断言不查它）
  const tabsBefore = await tabsCount()
  await pressKey(win, 'Enter', ['ctrl', 'shift'])
  await waitUntil(
    async () => {
      const s = await split()
      return s.panes.filter((p) => p.visible).length === 1 && s.panes.some((p) => p.zoomed)
    },
    8000,
    300
  )
  await pressKey(win, 'W', ['ctrl', 'shift'])
  const closed = await waitUntil(async () => (await split()).panes.length === 1, 8000)
  await delay(400)
  const s4 = await split()
  check(
    'zoom-close-pane',
    closed &&
      s4.panes.length === 1 &&
      s4.panes[0]!.visible &&
      !s4.panes[0]!.zoomed &&
      (await tabsCount()) === tabsBefore,
    JSON.stringify(s4.panes)
  )

  // 9) 单 pane 标签上按放大：无动作（满铺与放大无差别，守卫拦截）
  await pressKey(win, 'Enter', ['ctrl', 'shift'])
  await delay(600)
  const s5 = await split()
  check(
    'zoom-single-noop',
    s5.panes.length === 1 &&
      s5.panes[0]!.visible &&
      !s5.panes[0]!.zoomed &&
      (await tabsCount()) === tabsBefore,
    JSON.stringify(s5.panes)
  )

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_ZOOM_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}
