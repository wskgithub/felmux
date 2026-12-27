import { app, BrowserWindow } from 'electron'
import { randomUUID } from 'crypto'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { SuiteContext } from './context'
import { delay, argvFlag, waitUntil, typeChars, pressKey, argvHas } from './helpers'

// ── 分组侧栏回归（--e2e-sidebar）：真实 DOM 链路覆盖开关三条通路（标签栏按钮/
// 侧栏✕/Ctrl+Shift+B）、树结构与标签数组一致性、菜单建组/移入/改名、树内拖拽
// 入组/出组/同父重排（合成 DragEvent）、折叠、点选激活+焦点跟随、开关侧栏的
// 终端 resize 生效（cols 收窄）。走真实 userData：记原值结束还原 ──

interface SidebarState {
  setting: boolean
  sidebar: boolean
  tabbar: boolean
  termCols: number[]
  rows: Array<
    | { kind: 'tab'; title: string; active: boolean }
    | {
        kind: 'group'
        name: string
        count: number
        collapsed: boolean
        members: Array<{ title: string; active: boolean }>
      }
  >
}

export async function runSidebarSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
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
    console.log(`E2E_SIDEBAR ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const state = async (): Promise<SidebarState> =>
    JSON.parse(await js<string>('JSON.stringify(window.__e2eSidebarState())'))
  const paneHas = (idx: number, sub: string) =>
    json<boolean>(`window.__e2ePaneHas(${idx}, ${JSON.stringify(sub)})`)
  const tab = (idx: number, action: string) =>
    js<boolean>(`window.__e2eSidebarTab && window.__e2eSidebarTab(${idx}, '${action}')`)
  const group = (action: string) =>
    js<boolean>(`window.__e2eSidebarGroup && window.__e2eSidebarGroup('${action}')`)

  // 记录用户原设置（结束还原）：getSettings 返回 Promise，须 executeJavaScript 解析
  const prevSettings = await js<{ sidebarVisible: boolean; groupBroadcast: boolean }>(
    'window.api.getSettings()'
  )

  // 1) 启动态：标签栏在（含侧栏入口按钮）、无侧栏
  const s0 = await state()
  check(
    'boot-tabbar',
    s0.tabbar &&
      !s0.sidebar &&
      !s0.setting &&
      !!(await js<boolean>('!!document.querySelector(".tabbar .side-toggle")')),
    JSON.stringify({ tabbar: s0.tabbar, sidebar: s0.sidebar })
  )

  // 2) 标签栏按钮开侧栏：侧栏取代标签栏，设置持久化，可见终端 cols 收窄
  //    （ResizeObserver → fit → tmux resize 全链路）
  const colsBefore = s0.termCols[0] ?? 0
  const t1 = await js<{ sidebar: boolean; tabbar: boolean }>('window.__e2eSidebarToggle(true)')
  await delay(250)
  const s1 = await state()
  check(
    'open-btn-toggle',
    t1.sidebar && !t1.tabbar && s1.setting,
    JSON.stringify({ t1, setting: s1.setting })
  )
  check('resize-narrower', (s1.termCols[0] ?? 0) < colsBefore, `${colsBefore} -> ${s1.termCols[0]}`)
  await snap('01-sidebar-open')

  // 3) 建 3 个标签（+裸启动 1 个 = 4）：树 = 4 行根级标签
  await js('window.__e2eStart(3)')
  await waitUntil(
    async () => await json<boolean>('window.__e2e && window.__e2e.done && window.__e2e.created >= 3'),
    60000
  )
  const s2 = await state()
  check(
    'tree-flat',
    s2.rows.length === 4 && s2.rows.every((r) => r.kind === 'tab'),
    JSON.stringify(s2.rows.map((r) => (r.kind === 'tab' ? r.title : 'group')))
  )

  // 4) 右键菜单建组（含组名 Enter 提交）+ 移入第二名成员：与标签栏菜单同构建器。
  //    树行序随标签数组同步：[T0, 组{T1}, T2, T3] → [T0, 组{T1,T2}, T3]
  check('group-create', (await tab(1, 'new-group')) && (await group('commit-name')))
  await delay(300)
  const s3 = await state()
  check(
    'group-created-state',
    s3.rows.length === 4 &&
      s3.rows[1]!.kind === 'group' &&
      s3.rows[1].count === 1 &&
      s3.rows[1].members.length === 1,
    JSON.stringify(s3.rows)
  )
  check('group-move', (await tab(2, 'move')) === true)
  await delay(300)
  const s4 = await state()
  check(
    'group-moved-state',
    s4.rows.length === 3 &&
      s4.rows[0]!.kind === 'tab' &&
      s4.rows[1]!.kind === 'group' &&
      s4.rows[1].count === 2 &&
      s4.rows[1].members.length === 2,
    JSON.stringify(s4.rows)
  )
  await snap('02-sidebar-group')

  // 5) 双击改名（React 受控填值 + Enter 提交）
  check('rename-in-tree', (await tab(0, 'rename')) === true)
  await delay(300)
  const s5 = await state()
  check(
    'rename-committed',
    s5.rows[0]!.kind === 'tab' && s5.rows[0].title === '侧栏改名',
    JSON.stringify(s5.rows[0])
  )

  // 6) 树内拖拽（合成 DragEvent）：组外标签拖到组头 = 入组；成员拖到未分组行 =
  //    出组；两个未分组行互拖 = 同父重排。全程 .side-tab DOM 序：T0=0 起按数组序
  check('drag-into-group', (await js<boolean>('window.__e2eSidebarDrag(3, "group", 0)')) === true)
  await delay(300)
  const s6 = await state()
  check(
    'drag-into-state',
    s6.rows.length === 2 &&
      s6.rows[0]!.kind === 'tab' &&
      s6.rows[1]!.kind === 'group' &&
      s6.rows[1].count === 3,
    JSON.stringify(s6.rows)
  )
  check('drag-out-of-group', (await js<boolean>('window.__e2eSidebarDrag(2, "tab", 0)')) === true)
  await delay(300)
  const s7 = await state()
  check(
    'drag-out-state',
    s7.rows.length === 3 &&
      s7.rows[0]!.kind === 'tab' &&
      s7.rows[1]!.kind === 'tab' &&
      s7.rows[2]!.kind === 'group' &&
      s7.rows[2].count === 2 &&
      s7.rows[2].members.length === 2,
    JSON.stringify(s7.rows)
  )
  // 出组后根级行 = T2(DOM 0) 与 T0(DOM 1)：拖 T0 到 T2 上 = 同父重排
  check('drag-reorder', (await js<boolean>('window.__e2eSidebarDrag(1, "tab", 0)')) === true)
  await delay(300)
  const s8 = await state()
  check(
    'drag-reorder-state',
    s8.rows.length === 3 &&
      s8.rows[0]!.kind === 'tab' &&
      s8.rows[0].title === '侧栏改名' &&
      s8.rows[1]!.kind === 'tab' &&
      s8.rows[2]!.kind === 'group',
    JSON.stringify(s8.rows)
  )
  await snap('03-sidebar-dragged')

  // 7) 组折叠/展开（与标签栏共用 collapsed 态，随会话持久化）
  check('collapse-toggle', (await group('toggle')) === true)
  await delay(200)
  const s9 = await state()
  const collapsedGroup = s9.rows.find((r) => r.kind === 'group')
  check(
    'collapse-state',
    !!collapsedGroup &&
      collapsedGroup.kind === 'group' &&
      collapsedGroup.collapsed &&
      collapsedGroup.members.length === 0,
    JSON.stringify(s9.rows)
  )
  await js("document.querySelector('.side-head .tab-search')?.click()")
  const picker = "document.querySelector('[data-dialog=tabs] input')"
  check('search-button', await waitUntil(() => js<boolean>(picker + ' === document.activeElement'), 3000))
  await js(`{const el=${picker}; if(el) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, ${JSON.stringify(collapsedGroup?.name)})
    el.dispatchEvent(new Event('input', {bubbles:true}))
  }}`)
  await delay(200)
  check(
    'find-collapsed-group',
    (await js<number>("document.querySelectorAll('#tab-results small').length")) === collapsedGroup?.count
  )
  await snap('04-sidebar-search')
  await pressKey(win, 'Escape')
  await delay(150)
  check('escape-clears-first', await js<boolean>(picker + "?.value === ''"))
  await pressKey(win, 'Escape')
  await delay(150)
  check(
    'search-keeps-collapse',
    await js<boolean>(
      "!!document.querySelector('.side-group.collapsed') && !document.querySelector('[data-dialog=tabs]')"
    )
  )

  // Force a long menu in a short viewport. Check the actual visible item, not just the active index.
  await js(`{const el=document.querySelector('.side-group-head')
    el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:innerWidth-2,clientY:innerHeight-2}))
  }`)
  await delay(200)
  await js("document.querySelector('.ctx-menu').style.maxHeight='156px'")
  await pressKey(win, 'End')
  await delay(130)
  check(
    'menu-end-visible',
    await js<boolean>(`(()=>{
    const menu=document.querySelector('.ctx-menu')
    const active=menu?.querySelector('.ctx-item.active')
    return active?.dataset.key==='dissolve' && menu.scrollTop>0 && active.getBoundingClientRect().bottom <= menu.getBoundingClientRect().bottom
  })()`)
  )
  await pressKey(win, 'Home')
  await delay(130)
  check('menu-home', await js<boolean>("!!document.querySelector('.ctx-item.active[data-key=rename]')"))
  await pressKey(win, 'Escape')
  await delay(100)
  check('expand-toggle', (await group('toggle')) === true)

  // 8) 点树节点激活：焦点必须落进对应终端（侧栏行不可聚焦，点击后由 App
  //    [activeId] effect 聚焦），后续键盘输入到达被点标签
  check('click-activate', (await tab(0, 'click')) === true)
  await delay(400)
  const st = await json<{ panes: number; focused: number; visible: number; ae: string }>(
    'window.__e2eInputState()'
  )
  check(
    'click-focus-follows',
    st.focused === st.visible && st.focused >= 0 && st.ae.includes('xterm-helper-textarea'),
    JSON.stringify(st)
  )
  const mk = `sb${randomUUID().slice(0, 5)}`
  await typeChars(win, mk)
  await pressKey(win, 'Enter')
  check('type-after-click', await waitUntil(() => paneHas(st.visible, mk), 6000))

  // 9) 广播开关在侧栏组头同样受设置总开关门控（正反向）——完整广播路由已由
  //    --e2e-input 覆盖，这里只验侧栏 UI 接线
  check(
    'broadcast-hidden-when-off',
    !(await js<boolean>('!!document.querySelector(".side-group-head .g-broadcast")'))
  )
  const setViaSettingsPage = async (on: boolean): Promise<boolean> => {
    await js('window.__e2eSettings && window.__e2eSettings(true)')
    await delay(300)
    await js(`document.querySelectorAll('.settings-nav-item')[1]?.click()`)
    await delay(200)
    const ok = await js<boolean>(
      `(() => { const cb = document.querySelector('[data-setting="groupBroadcast"]'); ` +
        `if (!cb) return false; if (cb.checked !== ${on}) cb.click(); return cb.checked === ${on} })()`
    )
    await delay(150)
    await js('window.__e2eSettings && window.__e2eSettings(false)')
    await delay(150)
    return ok
  }
  if (prevSettings.groupBroadcast) await setViaSettingsPage(false)
  check('broadcast-btn-appears', (await setViaSettingsPage(true)) === true)
  const bc1 = await js<boolean>('!!document.querySelector(".side-group-head .g-broadcast.on")')
  check('broadcast-off-initially', !bc1)
  check(
    'broadcast-toggle-on-off',
    (await group('broadcast')) === true &&
      (await js<boolean>('!!document.querySelector(".side-group-head .g-broadcast.on")')) === true
  )
  check(
    'broadcast-toggle-back',
    (await group('broadcast')) === true &&
      (await js<boolean>('!!document.querySelector(".side-group-head .g-broadcast.on")')) === false
  )
  await js(
    `window.api.setSettings && window.api.setSettings({ groupBroadcast: ${!!prevSettings.groupBroadcast} })`
  )

  // 10) Ctrl+Shift+B（终端聚焦态，sendInputEvent 可信事件）：快捷键须穿透
  //     xterm 到达 App（若被认领则侧栏不会关），关闭后标签栏回归、设置落盘。
  //     设置页交互会把焦点留在 body，先点树行收回终端焦点（activateTab 对已
  //     激活标签同步聚焦），保证快捷键真实走「焦点在终端内」的通路
  check('refocus-before-shortcut', (await tab(0, 'click')) === true)
  await delay(300)
  const fs = await json<{ focused: number; visible: number; ae: string }>('window.__e2eInputState()')
  check(
    'focus-in-terminal',
    fs.ae.includes('xterm-helper-textarea') && fs.focused === fs.visible,
    JSON.stringify(fs)
  )
  await pressKey(win, 'B', ['ctrl', 'shift'])
  await delay(300)
  const s10 = await state()
  check(
    'shortcut-close',
    !s10.sidebar && s10.tabbar && !s10.setting,
    JSON.stringify({ sidebar: s10.sidebar, tabbar: s10.tabbar })
  )
  // 关闭后输入仍到达（快捷键处理没有弄丢焦点/没有把 \x02 打进 shell）
  const mk2 = `sc${randomUUID().slice(0, 5)}`
  await typeChars(win, mk2)
  await pressKey(win, 'Enter')
  check('type-after-shortcut', await waitUntil(() => paneHas(fs.visible, mk2), 6000))
  await snap('04-shortcut-back')

  // 11) 快捷键再开 + 侧栏 ✕ 关：三条开关通路全覆盖
  await pressKey(win, 'B', ['ctrl', 'shift'])
  await delay(300)
  const reopened = await state()
  check('shortcut-reopen', reopened.sidebar && !reopened.tabbar)
  const t2 = await js<{ sidebar: boolean; tabbar: boolean }>('window.__e2eSidebarToggle(false)')
  check('close-btn-toggle', !t2.sidebar && t2.tabbar, JSON.stringify(t2))

  // 12) 设置还原（侧栏开着退出会改变下次启动布局，必须回到原值）
  await js(
    `window.api.setSettings && window.api.setSettings({ sidebarVisible: ${!!prevSettings.sidebarVisible} })`
  )
  const final = await js<{ sidebarVisible: boolean; groupBroadcast: boolean }>('window.api.getSettings()')
  check(
    'settings-restored',
    final.sidebarVisible === prevSettings.sidebarVisible &&
      final.groupBroadcast === prevSettings.groupBroadcast,
    JSON.stringify({ final, prev: prevSettings })
  )

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_SIDEBAR_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}

// ── 命令面板回归（--e2e-palette）：真实快捷键通路（sendInputEvent 注入
// Ctrl+Shift+P，含终端聚焦态穿透 xterm 的实证）+ 面板内模糊过滤、键盘导航、
// Enter/鼠标执行、二段改名、上下文命令随状态出现（固定置灰关闭、广播随设置
// 门控、主题当前项置灰）、Esc 关闭与焦点归还。走真实 userData：记原值结束还原 ──

interface PaletteState {
  open: boolean
  mode: string
  value: string
  count: number
  selected: number
  empty: boolean
  items: Array<{ key: string; label: string; disabled: boolean }>
}

const PALETTE_THEME_LABEL: Record<string, string> = {
  dark: '深色',
  light: '浅色',
  system: '跟随系统'
}

export async function runPaletteSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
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
    console.log(`E2E_PALETTE ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const state = async (): Promise<PaletteState> =>
    JSON.parse(await js<string>('JSON.stringify(window.__e2ePaletteState())'))
  // __e2ePaletteInput/Key/Click 返回 Promise，须由 executeJavaScript 解析
  const input = (text: string) => js<PaletteState>(`window.__e2ePaletteInput(${JSON.stringify(text)})`)
  const key = (k: string) => js<PaletteState>(`window.__e2ePaletteKey('${k}')`)
  const clickItem = (i: number) => js<PaletteState>(`window.__e2ePaletteClick(${i})`)
  // 幂等开面板：某步 Enter 落空（空过滤/置灰项）时面板保持打开，直接再按
  // Ctrl+Shift+P 会把它反向关掉——已开就直接复用当前面板
  const open = async (): Promise<PaletteState> => {
    let s = await state()
    if (s.open) return s
    await pressKey(win, 'P', ['ctrl', 'shift'])
    await delay(300)
    return state()
  }
  const sessionCount = async () => (await json<{ count: number }>('window.__e2eSessionState()')).count
  const paneHas = (idx: number, sub: string) =>
    json<boolean>(`window.__e2ePaneHas(${idx}, ${JSON.stringify(sub)})`)

  // 真实显示器上物理鼠标指针可能恰好停在面板列表区域：Chromium 会给指针下的
  // 命令项派发 mouseenter，面板的悬停选中会把初始选中从 0 挪走（悬停选中本身
  // 是正常产品行为）。先合成一次鼠标移动把指针带离面板区，断言才不受环境影响
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 640, y: 600 })
  await delay(150)

  // 记录用户原设置（结束还原）：getSettings 返回 Promise，须 executeJavaScript 解析
  const prevSettings = await js<{ sidebarVisible: boolean; groupBroadcast: boolean; theme: string }>(
    'window.api.getSettings()'
  )
  const themeBefore = await js<string>('document.documentElement.dataset.theme')

  // 1) 裸启动 1 + __e2eStart(2) = 3 个标签；面板初始关闭
  await js('window.__e2eStart(2)')
  await waitUntil(
    async () => await json<boolean>('window.__e2e && window.__e2e.done && window.__e2e.created >= 2'),
    60000
  )
  const s0 = await state()
  check('boot-closed', !s0.open)

  // 2) 终端聚焦态按 Ctrl+Shift+P：快捷键须穿透 xterm 到达 App（若被键位表认领
  //    面板不会开），面板开、输入框聚焦、全量列表就绪
  check('focus-in-terminal', (await js<boolean>('window.__e2eFocus()')) === true)
  await delay(200)
  const fs0 = await json<{ focused: number; visible: number; ae: string }>('window.__e2eInputState()')
  check(
    'terminal-focused',
    fs0.ae.includes('xterm-helper-textarea') && fs0.focused === fs0.visible,
    JSON.stringify(fs0)
  )
  const s1 = await open()
  const ae1 = await js<string>('String(document.activeElement && document.activeElement.className)')
  check(
    'shortcut-open',
    s1.open && s1.mode === 'cmd' && s1.selected === 0 && s1.count >= 10,
    JSON.stringify({ count: s1.count, selected: s1.selected })
  )
  check('input-focused', ae1.includes('palette-input'), ae1)
  check(
    'commands-listed',
    s1.items.some((i) => i.key === 'quit') &&
      s1.items.filter((i) => i.key.startsWith('switch:')).length === 2,
    `switch=${s1.items.filter((i) => i.key.startsWith('switch:')).length}`
  )
  await snap('01-palette-open')

  // 3) Esc 关闭 + 焦点归还终端（面板输入框拿着焦点时终端收不到键盘）
  const sEsc = await key('Escape')
  check('esc-close', !sEsc.open)
  const fs1 = await json<{ focused: number; visible: number; ae: string }>('window.__e2eInputState()')
  check(
    'focus-return',
    fs1.ae.includes('xterm-helper-textarea') && fs1.focused === fs1.visible,
    JSON.stringify(fs1)
  )
  const mk = `pa${randomUUID().slice(0, 5)}`
  await typeChars(win, mk)
  await pressKey(win, 'Enter')
  check('type-after-esc', await waitUntil(() => paneHas(fs1.visible, mk), 6000))

  // 4) 快捷键 toggle：开 → 再按即关（直接按 P，不经过幂等 open）
  await open()
  await pressKey(win, 'P', ['ctrl', 'shift'])
  await delay(300)
  check('shortcut-toggle-close', !(await state()).open)

  // 5) 过滤「新建」+ Enter：走 new-tab 命令建第 4 个标签
  const sNew = await (await open(), input('新建'))
  check(
    'filter-newtab',
    sNew.count >= 2 && sNew.items[0]!.key === 'new-tab',
    JSON.stringify(sNew.items.map((i) => i.key))
  )
  await key('Enter')
  check('newtab-exec', await waitUntil(async () => (await sessionCount()) === 4, 6000))

  // 6) 按 profile 名过滤建第 5 个标签（取首个可用 profile）
  const profiles =
    await js<Array<{ id: string; name: string; available?: boolean }>>('window.api.listProfiles()')
  const prof = profiles.find((p) => p.available !== false)!
  const sProf = await (await open(), input(prof.name))
  check(
    'filter-profile',
    sProf.items.some((i) => i.key === `new-tab:${prof.id}`),
    JSON.stringify({ prof: prof.id, items: sProf.items.map((i) => i.key) })
  )
  await key('Enter')
  check('profile-exec', await waitUntil(async () => (await sessionCount()) === 5, 6000))

  // 7) 二段改名：rename 命令切入改名模式（预填当前标题）→ 填新名 Enter →
  //    标题落库且进入「手动改名后 shell 标题不再覆盖」态；Esc 则返回命令模式不落
  const sRen1 = await (await open(), input('重命名'))
  check('rename-entry', sRen1.items[0]?.key === 'rename')
  await key('Enter')
  const sRen2 = await state()
  check('rename-mode', sRen2.open && sRen2.mode === 'rename' && sRen2.value !== '', sRen2.value)
  await input('面板改名')
  await key('Enter')
  await delay(300)
  const sess1 = await json<{ titles: string[]; renamed: number }>('window.__e2eSessionState()')
  check('rename-exec', sess1.titles.includes('面板改名') && sess1.renamed >= 1)
  await open()
  await input('重命名')
  await key('Enter')
  const sRen3 = await key('Escape')
  check('rename-esc-back', sRen3.open && sRen3.mode === 'cmd')
  await key('Escape')

  // 8) 标签快速切换：过滤「切换」列出除活跃外的全部 4 个；↑↓ 导航；Enter 切走
  //    再按新标题切回（visible = 活跃 pane 下标）
  const sSw = await (await open(), input('切换'))
  check(
    'switch-listed',
    sSw.count === 4 && sSw.items.every((i) => i.key.startsWith('switch:')),
    JSON.stringify(sSw.items.map((i) => i.key))
  )
  const sDown = await key('ArrowDown')
  check('arrow-down', sDown.selected === 1, `selected=${sDown.selected}`)
  const sUp = await key('ArrowUp')
  check('arrow-up', sUp.selected === 0, `selected=${sUp.selected}`)
  await key('Enter')
  await delay(400)
  const fs2 = await json<{ focused: number; visible: number }>('window.__e2eInputState()')
  check('switch-exec', fs2.visible === 0 && fs2.focused === 0, JSON.stringify(fs2))
  const sBack = await (await open(), input('面板改名'))
  check(
    'switch-filter',
    sBack.items.length === 1 && sBack.items[0]!.key.startsWith('switch:'),
    JSON.stringify(sBack.items.map((i) => i.key))
  )
  await key('Enter')
  await delay(400)
  const fs3 = await json<{ focused: number; visible: number }>('window.__e2eInputState()')
  check('switch-back', fs3.visible === 4 && fs3.focused === 4, JSON.stringify(fs3))

  // 9) 固定：命令固定当前标签（pinned 计数 +1，标签挪到头部）；固定后关闭命令
  //    置灰（防误关语义与快捷键/× 一致）；再执行变「取消固定」恢复
  const sPin = await (await open(), input('固定'))
  check('pin-entry', sPin.items[0]?.key === 'pin' && !sPin.items[0].disabled)
  await key('Enter')
  await delay(300)
  const sess2 = await json<{ pinned: number }>('window.__e2eSessionState()')
  check('pin-exec', sess2.pinned === 1)
  const sClose = await (await open(), input('关闭'))
  check('close-disabled-when-pinned', sClose.items[0]?.key === 'close' && sClose.items[0].disabled)
  await key('Escape')
  const sUnpin = await (await open(), input('取消固定'))
  check('unpin-entry', sUnpin.items[0]?.key === 'pin' && sUnpin.items[0].label.includes('取消固定'))
  await key('Enter')
  await delay(300)
  const sess3 = await json<{ pinned: number }>('window.__e2eSessionState()')
  check('unpin-exec', sess3.pinned === 0)

  // 10) 分组与广播：建组命令入新组；广播命令随设置总开关门控（关时过滤「广播」
  //     为空）→ 设置页真实开启 → 命令出现并执行（广播组计数 1）→ 移出组清空
  const sGrp = await (await open(), input('新组'))
  check('group-new-entry', sGrp.items[0]?.key === 'group-new')
  await key('Enter')
  await delay(300)
  const sess4 = await json<{ groups: Array<{ members: number }> }>('window.__e2eSessionState()')
  check('group-new-exec', sess4.groups.length === 1 && sess4.groups[0].members === 1)
  const sBc0 = await (await open(), input('广播'))
  check('broadcast-hidden-when-off', sBc0.count === 0 && sBc0.empty)
  await key('Escape')
  const setViaSettingsPage = async (on: boolean): Promise<boolean> => {
    await js('window.__e2eSettings && window.__e2eSettings(true)')
    await delay(300)
    await js(`document.querySelectorAll('.settings-nav-item')[1]?.click()`)
    await delay(200)
    const ok = await js<boolean>(
      `(() => { const cb = document.querySelector('[data-setting="groupBroadcast"]'); ` +
        `if (!cb) return false; if (cb.checked !== ${on}) cb.click(); return cb.checked === ${on} })()`
    )
    await delay(150)
    await js('window.__e2eSettings && window.__e2eSettings(false)')
    await delay(150)
    return ok
  }
  check('broadcast-setting-on', (await setViaSettingsPage(true)) === true)
  const sBc1 = await (await open(), input('广播'))
  check(
    'broadcast-cmd-appears',
    sBc1.items.some((i) => i.key === 'group-broadcast'),
    JSON.stringify(sBc1.items.map((i) => i.key))
  )
  await key('Enter')
  const bs = await json<{ groups: number }>('window.__e2eBroadcastState()')
  check('broadcast-exec', bs.groups === 1, JSON.stringify(bs))
  const sLeave = await (await open(), input('移出'))
  check('group-leave-entry', sLeave.items[0]?.key === 'group-leave')
  await key('Enter')
  await delay(300)
  const sess5 = await json<{ groups: unknown[] }>('window.__e2eSessionState()')
  check('group-leave-exec', sess5.groups.length === 0)

  // 11) 主题：三条 + 当前项置灰；「浅色」执行后 html data-theme 立变；按原主题
  //     名切回应还原
  const sTheme = await (await open(), input('主题'))
  check('theme-listed', sTheme.count === 3, JSON.stringify(sTheme.items.map((i) => i.key)))
  const curTheme = sTheme.items.find((i) => i.key === `theme:${prevSettings.theme}`)
  check('theme-current-disabled', !!curTheme && curTheme.disabled === true)
  await input('浅色')
  await key('Enter')
  await delay(300)
  const dt1 = await js<string>('document.documentElement.dataset.theme')
  check('theme-light', dt1 === 'light', dt1)
  await snap('02-palette-light')
  await open()
  await input(PALETTE_THEME_LABEL[prevSettings.theme] ?? '深色')
  await key('Enter')
  await delay(300)
  const dt2 = await js<string>('document.documentElement.dataset.theme')
  check('theme-revert', dt2 === themeBefore, `${dt2} vs ${themeBefore}`)

  // 12) 侧栏命令：开（侧栏取代标签栏）/ 关，label 随当前状态翻转
  const sSide = await (await open(), input('侧栏'))
  check('sidebar-entry', sSide.items[0]?.key === 'sidebar')
  await key('Enter')
  await delay(300)
  const side1 = await json<{ sidebar: boolean; tabbar: boolean }>('window.__e2eSidebarState()')
  check('sidebar-exec', side1.sidebar && !side1.tabbar, JSON.stringify(side1))
  await snap('03-palette-sidebar')
  const sSide2 = await (await open(), input('侧栏'))
  check('sidebar-label-flip', sSide2.items[0]?.label.includes('隐藏') === true)
  await key('Enter')
  await delay(300)
  const side2 = await json<{ sidebar: boolean; tabbar: boolean }>('window.__e2eSidebarState()')
  check('sidebar-back', !side2.sidebar && side2.tabbar, JSON.stringify(side2))

  // 13) 设置命令：Enter 打开设置页；关闭（Esc 与 × 两条路）都必须归还焦点到
  //     活跃终端——焦点曾落在设置控件上时随卸载掉到 body，终端键盘输入会静默
  //     失效（合成 el.click() 不移焦点测不出，须先真实 .focus() 进设置页）
  const sSet = await (await open(), input('打开设置'))
  check('settings-entry', sSet.items[0]?.key === 'settings')
  await key('Enter')
  await delay(300)
  check('settings-exec', (await js<boolean>('!!document.querySelector(".settings")')) === true)
  await js('document.querySelector(\'[data-setting="fontSize"]\').focus()')
  await delay(150)
  await pressKey(win, 'Escape')
  await delay(300)
  const escState = await json<{ focused: number; visible: number }>('window.__e2eInputState()')
  check(
    'settings-esc',
    (await js<boolean>('!!document.querySelector(".settings")')) === false &&
      escState.focused === escState.visible &&
      escState.focused >= 0,
    JSON.stringify(escState)
  )
  const findSetting = await (await open(), input('设置搜索'))
  check('find-setting-entry', findSetting.items[0]?.key === 'find-setting')
  await key('Enter')
  await delay(400)
  check('find-setting-focus', await js<boolean>("document.activeElement.matches('.settings-find input')"))
  await delay(150)
  await js('document.querySelector(".settings-close")?.click()')
  await delay(300)
  const xState = await json<{ focused: number; visible: number; ae: string }>('window.__e2eInputState()')
  check(
    'settings-x-close-focus',
    (await js<boolean>('!!document.querySelector(".settings")')) === false &&
      xState.focused === xState.visible &&
      xState.ae.includes('xterm-helper-textarea'),
    JSON.stringify(xState)
  )

  const beforeJump = await js<string>('window.api.getSettings().then(JSON.stringify)')
  await open()
  // A stationary pointer must not highlight a second row after keyboard navigation.
  const point = await js<{ x: number; y: number }>(`(() => {
    const rect = document.querySelectorAll('.palette-item')[2].getBoundingClientRect()
    return {x: Math.round(rect.left+25), y: Math.round(rect.top+10)}
  })()`)
  win.webContents.sendInputEvent({ type: 'mouseMove', ...point })
  await delay(120)
  check('pointer-selects', (await state()).selected === 2)
  await key('ArrowUp')
  check(
    'one-selection',
    await js<boolean>(`(()=>{
    const list = [...document.querySelectorAll('.palette-item')]
    return list[1].getAttribute('aria-selected') === 'true' && list.filter(
      el=>getComputedStyle(el).backgroundColor !== 'rgba(0, 0, 0, 0)'
    ).length === 1
  })()`)
  )
  win.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 })
  const browse = await input('?')
  check('browse-settings', browse.count > 30 && browse.items.every((i) => i.key.startsWith('setting:')))
  await key('ArrowUp')
  check(
    'palette-scroll',
    await js<boolean>(`(()=>{
    const field=document.querySelector('.palette-input')
    const row=document.getElementById(field.getAttribute('aria-activedescendant'))
    return row?.classList.contains('active') && row.parentElement.scrollTop > 0 &&
      row.getBoundingClientRect().bottom <= row.parentElement.getBoundingClientRect().bottom
  })()`)
  )
  const idle = await input('？休眠')
  check('localized-direct-hit', idle.items[0]?.key === 'setting:idleMinutes')
  await js(`for (const key of ['Enter','Escape']) document.querySelector('.palette-input')?.dispatchEvent(
    new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true,isComposing:true}))`)
  await delay(100)
  check('palette-ime', (await state()).open && !(await js<boolean>("!!document.querySelector('.settings')")))
  await pressKey(win, 'Enter')
  check(
    'direct-focus',
    await waitUntil(
      () => js<boolean>("!!document.activeElement.querySelector('[data-setting=idleMinutes]')"),
      3000
    )
  )
  await open()
  await key('Escape')
  check(
    'palette-esc-keeps-settings',
    await js<boolean>("!!document.activeElement.querySelector('[data-setting=idleMinutes]')")
  )
  await open()
  await input('?font')
  await snap('05-palette-settings')
  await input('?fontSize')
  await key('Enter')
  check(
    'jump-while-open',
    await waitUntil(
      () => js<boolean>("!!document.activeElement.querySelector('[data-setting=fontSize]')"),
      2500
    )
  )
  await pressKey(win, 'Escape')
  await delay(200)
  check('jump-no-change', beforeJump === (await js<string>('window.api.getSettings().then(JSON.stringify)')))
  check('jump-return-focus', await js<boolean>("document.activeElement.matches('.xterm-helper-textarea')"))

  // 14) 空结果态：乱串过滤无命中显示空态，Enter 不误执行也不崩，Esc 正常关闭
  const sEmpty = await (await open(), input('zzqx不存在的命令'))
  check('empty-state', sEmpty.count === 0 && sEmpty.empty)
  const sNoop = await key('Enter')
  check('empty-enter-noop', sNoop.open)
  await key('Escape')

  // 15) 鼠标点击执行（真实 onClick）：点第二个「新建」项（profile 命令）建标签
  const c0 = await sessionCount()
  await open()
  await input('新建')
  await clickItem(1)
  check('mouse-click-exec', await waitUntil(async () => (await sessionCount()) === c0 + 1, 6000))

  // 16) 设置还原（主题/侧栏/广播开关被测试动过，退出前回到用户原值）
  await js(
    `window.api.setSettings && window.api.setSettings({ sidebarVisible: ${!!prevSettings.sidebarVisible}, ` +
      `groupBroadcast: ${!!prevSettings.groupBroadcast}, theme: '${prevSettings.theme}' })`
  )
  const final = await js<{ sidebarVisible: boolean; groupBroadcast: boolean; theme: string }>(
    'window.api.getSettings()'
  )
  check(
    'settings-restored',
    final.sidebarVisible === prevSettings.sidebarVisible &&
      final.groupBroadcast === prevSettings.groupBroadcast &&
      final.theme === prevSettings.theme,
    JSON.stringify({ final, prev: prevSettings })
  )

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_PALETTE_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}
