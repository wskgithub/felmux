import { app, BrowserWindow } from 'electron'
import { execFile } from 'child_process'
import { randomUUID } from 'crypto'
import { readFileSync } from 'fs'
import { join } from 'path'
import type { SuiteContext } from './context'
import { delay, argvFlag, waitUntil, pressKey } from './helpers'

// ── 会话保持两段回归（--e2e-session=phase1 / phase2，共享 --e2e-user-data）──
// phase1：建标签 + pin + 建组 + 改名 + 输入标记串 → 保留退出（detach）；
// phase2：附着恢复 → 断言标签数/固定/分组/改名态/屏幕回放/可继续交互 → 终结清场。
// 两个进程顺序跑，最接近真实"重启应用"

export async function runSessionPhase1(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, hub, persistSession } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string) => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const marker = `SESS1_${randomUUID().slice(0, 8)}`

  // 裸启动已开 1 个默认标签，再追加 2 个 → 共 3 个
  await js('window.__e2eStart(2)')
  await waitUntil(
    async () =>
      (await js<string>(`JSON.stringify(window.__e2e && window.__e2e.done && window.__e2e.created >= 2)`)) ===
      'true',
    60000
  )

  // 标记串打进第一个标签（恢复后回放断言用）
  const ids = await json<string[]>('window.__e2eIds()')
  let seen = false
  const tap = (_id: string, d: string) => {
    if (d.includes(marker)) seen = true
  }
  hub.on('term:data', tap)
  backend.write(ids[0], `echo ${marker}\r`)
  const echoed = await waitUntil(() => seen, 8000, 200)
  hub.off('term:data', tap)
  console.log(`E2E_SESS1 ${echoed ? 'marker-echo' : 'marker-FAIL'}`)
  console.log(`E2E_SESS1_MARKER ${marker}`) // 外部脚本传给 phase2 断言回放

  // 分屏（标签 2，建组之前的原位下标）：真实快捷键链路 Ctrl+Shift+D → 2 pane。
  // phase2 断言布局经 tmux 权威重建恢复
  const tab2 = await json<{ x: number; y: number; width: number; height: number }>(
    'document.querySelectorAll(".tab")[2].getBoundingClientRect()'
  )
  const t2x = Math.round(tab2.x + tab2.width / 2)
  const t2y = Math.round(tab2.y + tab2.height / 2)
  win.webContents.sendInputEvent({ type: 'mouseDown', x: t2x, y: t2y, button: 'left', clickCount: 1 })
  win.webContents.sendInputEvent({ type: 'mouseUp', x: t2x, y: t2y, button: 'left', clickCount: 1 })
  await delay(300)
  await pressKey(win, 'D', ['ctrl', 'shift'])
  const splitOk = await waitUntil(
    async () => (await json<number>('window.__e2eSplitState().panes.length')) === 2,
    8000
  )
  console.log(`E2E_SESS1 split ${splitOk ? 'ok' : 'FAIL'}`)

  const splitIds = await json<string[]>('window.__e2eSplitState().panes.map(p => p.id)')
  for (const [i, id] of splitIds.entries()) backend.write(id, `echo P${i}_${marker}\r`)
  await delay(400)

  // 放大标签 2 的活跃 pane（真实 Ctrl+Shift+Enter 链路）：zoom 态存于 tmux 侧，
  // phase2 断言随会话恢复原样重建
  await pressKey(win, 'Enter', ['ctrl', 'shift'])
  const zoomOk = await waitUntil(
    async () => (await json<boolean>('window.__e2eSplitState().zoomBadge')) === true,
    8000
  )
  console.log(`E2E_SESS1 zoom ${zoomOk ? 'ok' : 'FAIL'}`)

  // UI 态：pin 标签0 → 标签1 建组并命名 → 标签2 移入 → 标签0 改名
  const menu = async (idx: number, action: string) =>
    (await js<boolean>(`window.__e2eTabMenu && window.__e2eTabMenu(${idx}, '${action}')`)) === true
  console.log(`E2E_SESS1 pin ${(await menu(0, 'pin')) ? 'ok' : 'FAIL'}`)
  console.log(`E2E_SESS1 new-group ${(await menu(1, 'new-group')) ? 'ok' : 'FAIL'}`)
  console.log(`E2E_SESS1 commit-name ${(await menu(0, 'commit-name')) ? 'ok' : 'FAIL'}`)
  console.log(`E2E_SESS1 move ${(await menu(2, 'move')) ? 'ok' : 'FAIL'}`)
  console.log(`E2E_SESS1 rename ${(await menu(0, 'rename')) ? 'ok' : 'FAIL'}`)
  await delay(700) // 等渲染层 session:sync debounce 到达主进程

  // 保留退出：先以主进程权威状态落盘，再 detach（不 kill 会话）
  persistSession()
  await backend.dispose({ keep: true })
  console.log('E2E_SESS1_DONE')
  app.exit(echoed ? 0 : 1)
}

export async function runSessionPhase2(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, hub, sessionStore } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string) => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_SESS2 ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }

  interface RestoredState {
    count: number
    pinned: number
    renamed: number
    groups: Array<{ name: string; members: number }>
    titles: string[]
  }
  // 渲染层 mount → session:restore → 标签恢复（轮询直到拿到状态）
  const pollState = async (): Promise<RestoredState | null> => {
    const s = await json<RestoredState | null>('window.__e2eSessionState && window.__e2eSessionState()')
    return s && s.count > 0 ? s : null
  }
  let st: RestoredState | null = null
  const deadline = Date.now() + 15000
  while (Date.now() < deadline) {
    st = await pollState()
    if (st) break
    await delay(300)
  }

  check('tabs-restored', !!st && st.count === 3, JSON.stringify(st))
  if (!st) {
    console.log('E2E_SESS2_RESULT ' + JSON.stringify({ ok: false, results }))
    await backend.dispose().catch(() => undefined)
    app.exit(1)
    return
  }
  check(
    'interruption-notice',
    await json<boolean>("!!document.querySelector('[data-recovery]')"),
    'recovery center'
  )
  check('pin-restored', st.pinned === 1, `pinned=${st.pinned}`)
  check(
    'group-restored',
    st.groups.length === 1 && st.groups[0].name === '组 1' && st.groups[0].members === 2,
    JSON.stringify(st.groups)
  )
  check('rename-restored', st.renamed === 1, `renamed=${st.renamed}`)

  // 屏幕回放：恢复后的第一个标签应含有 phase1 的标记串（capture-pane 快照写入
  // xterm）。回放是异步链路（TermView 挂载 → replayTerm IPC → capture-pane →
  // t.write），标签状态就绪不等于回放落笔——轮询等待而非单次采样，消除启动
  // 时序竞态（断言本身不变：超时未出现即 FAIL）
  const marker = argvFlag('--e2e-sess-marker') ?? '__no_marker__'
  check(
    'replay-marker',
    await waitUntil(
      async () => await json<boolean>(`window.__e2ePaneHas(0, ${JSON.stringify(marker)})`),
      4000,
      200
    )
  )

  // 恢复的会话可继续交互：向第一个标签注入新回显
  const ids = await json<string[]>('window.__e2eIds()')
  const probe = `SESS2_${randomUUID().slice(0, 8)}`
  let probeSeen = false
  const tap = (_id: string, d: string) => {
    if (d.includes(probe)) probeSeen = true
  }
  hub.on('term:data', tap)
  backend.write(ids[0], `echo ${probe}\r`)
  check('interactive', await waitUntil(() => probeSeen, 8000, 200))
  hub.off('term:data', tap)

  // 分屏恢复：标签 2 的 2 pane 布局经 tmux 权威重建（list-panes 对账），
  // 且回放覆盖（phase1 时标签 2 首 pane 含 marker 前 shell 输出）与可交互
  check(
    'split-restored',
    await json<boolean>(
      `[...document.querySelectorAll('.tab-view')].some((v) => v.querySelectorAll('.pane-box').length === 2)`
    )
  )
  const splitPaneId = await json<string>(
    `(function () {
      const v = [...document.querySelectorAll('.tab-view')].find(
        (x) => x.querySelectorAll('.pane-box').length === 2
      )
      return v ? (v.querySelectorAll('.pane-box')[1].dataset.paneId ?? '') : ''
    })()`
  )
  check('split-panes-registered', splitPaneId.length > 0)
  check(
    'split-both-replayed',
    await waitUntil(
      () =>
        js<boolean>(`[...document.querySelectorAll('.tab-view')]
      .some(v => v.querySelectorAll('.pane-box').length === 2 &&
        [...v.querySelectorAll('.pane-box')].every((p, i) =>
          window.__e2ePaneHas(window.__e2eIds().indexOf(p.dataset.paneId), 'P'+i+'_'+${JSON.stringify(marker)})))`),
      5000,
      150
    )
  )
  // 放大恢复：zoom 态存于 tmux（resize-pane -Z），附着对账后标签 2 仍在放大中
  //（恰一个 pane 带 zoom 标记 + 放大徽标在位；不依赖该标签此刻是否可见）
  check(
    'zoom-restored',
    await json<boolean>(
      `(function () {
        const v = [...document.querySelectorAll('.tab-view')].find(
          (x) => x.querySelectorAll('.pane-box').length === 2
        )
        if (!v) return false
        const boxes = [...v.querySelectorAll('.pane-box')]
        return boxes.filter((b) => b.dataset.zoomed === '1').length === 1 && !!v.querySelector('.pane-zoom-badge')
      })()`
    )
  )
  if (splitPaneId) {
    const probe2 = `SESS2S_${randomUUID().slice(0, 8)}`
    let probe2Seen = false
    const tap2 = (_id: string, d: string) => {
      if (d.includes(probe2)) probe2Seen = true
    }
    hub.on('term:data', tap2)
    backend.write(splitPaneId, `echo ${probe2}\r`)
    check('split-interactive', await waitUntil(() => probe2Seen, 8000, 200))
    hub.off('term:data', tap2)
  }

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_SESS2_RESULT ' + JSON.stringify({ ok: allOk, results }))
  sessionStore.clear() // 清场：不留 sessions.json，重跑 phase1 从零开始
  await backend.dispose()
  app.exit(allOk ? 0 : 1)
}

// ── 在保会话 × 外部目录冷启动回归（--e2e-keep=seed / open，共享 --e2e-user-data）──
// 历史 bug：Nautilus 右键（--open-dir）冷启动撞上在保会话的附着流程——渲染层
// cli:open-dir 触发的 new-window 抢在 attach-session 前执行，落进控制客户端的
// 副产品 session，随即被附着清场的 kill-session 连带销毁（%unlinked-window-close
// 无人处理），标签永久空白；且 --open-dir 启动会整体跳过会话恢复。两段回归：
// seed 建一个在保标签保留退出；open 以 --open-dir=<dir> 冷启动，断言恢复标签
// 与目录标签并存、目录标签可交互（空白即 FAIL）

export async function runKeepSeedSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, hub, persistSession } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string) => JSON.parse(await js<string>(`JSON.stringify(${expr})`))

  // 裸启动的默认标签就位（__e2eStart 不掺和，保持「真实用户使用后退出」形态）
  await waitUntil(async () => await json<boolean>('window.__e2eSessionState().count >= 1'), 30000, 300)
  // 标签打上活体标记（open 段断言回放内容）
  const marker = `KEEPSEED_${randomUUID().slice(0, 8)}`
  const ids = await json<string[]>('window.__e2eIds()')
  let seen = false
  const tap = (_id: string, d: string) => {
    if (d.includes(marker)) seen = true
  }
  hub.on('term:data', tap)
  backend.write(ids[0], `echo ${marker}\r`)
  const echoed = await waitUntil(() => seen, 8000, 200)
  hub.off('term:data', tap)
  console.log(`E2E_KEEPSEED ${echoed ? 'marker-ok' : 'marker-FAIL'}`)
  console.log(`E2E_KEEPSEED_MARKER ${marker}`)

  await delay(700) // 等渲染层 session:sync debounce 到达主进程
  // 保留退出（与真实关窗路径的差异：不经 window-all-closed 的空闲裁剪，idle
  // shell 原样保留——open 段要恢复的正是它）
  persistSession()
  await backend.dispose({ keep: true })
  console.log('E2E_KEEPSEED_DONE')
  app.exit(echoed ? 0 : 1)
}

export async function runKeepOpenSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, hub, sessionStore, cliOpenDir } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string) => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_KEEPOPEN ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }

  // 启动命令行带 --open-dir=<dir>：恢复标签 + 目录标签应并存（历史上此刻只剩
  // 一个永久空白的目录标签）
  const dir = cliOpenDir ?? ''
  const dirTitle = dir.split('/').filter(Boolean).pop() ?? ''
  const got = await waitUntil(
    async () => {
      const st = await json<{ count: number; titles: string[] }>('window.__e2eSessionState()')
      return st.count === 2 && st.titles.includes(dirTitle)
    },
    30000,
    300
  )
  const st = await json<{ count: number; titles: string[] }>('window.__e2eSessionState()')
  check('tabs-restored-and-opened', got && st.count === 2 && st.titles.includes(dirTitle), JSON.stringify(st))

  const ids = await json<string[]>('window.__e2eIds()')
  check('ids-registered', ids.length === 2, JSON.stringify(ids))
  // 目录标签（按标题定位 tab，再经 terms 顺序换 pane 下标）必须活着：回显往返。
  // 竞态未修复时该窗口已被 kill，写进去的输入永远没有回音
  const idxByTitle = await json<number>(
    `(function () { const t = ${JSON.stringify(dirTitle)}; ` +
      'const tabs = window.__e2eSessionState().titles; return tabs.indexOf(t) })()'
  )
  // terms Map 顺序 == 标签顺序（恢复标签先挂载、目录标签后建）
  const echoTo = async (idx: number, tag: string): Promise<boolean> => {
    const m = `${tag}_${randomUUID().slice(0, 6)}`
    let seen = false
    const tap = (_id: string, d: string) => {
      if (d.includes(m)) seen = true
    }
    hub.on('term:data', tap)
    backend.write(ids[idx], `echo ${m}\r`)
    const ok = await waitUntil(() => seen, 8000, 200)
    hub.off('term:data', tap)
    return ok
  }
  check('open-dir-tab-live', await echoTo(idxByTitle, 'KEEPOPEN'))
  // 恢复的 seed 标签同样可交互（附着 + 回放 + 输入链路整体健康）
  check('restored-tab-live', await echoTo(idxByTitle === 0 ? 1 : 0, 'KEEPREST'))

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_KEEPOPEN_RESULT ' + JSON.stringify({ ok: allOk, results }))
  sessionStore.clear()
  await backend.dispose()
  app.exit(allOk ? 0 : 1)
}

// ── 空闲终端回收回归（--e2e-keep=prune）：3 个空闲 shell 标签 + 1 个前台
// sleep 的忙碌标签 → pruneIdleWindows 只留忙碌窗口；渲染层对被裁标签呈现
// 「会话已退出」态、忙碌标签不受影响且可交互；落盘只余忙碌标签 ──

export async function runKeepPruneSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, hub, sessionStore, persistSession } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string) => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_KEEPPRUNE ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }

  // 裸启动 1 个 + 追加 2 个 = 3 个空闲标签
  await waitUntil(async () => await json<boolean>('window.__e2eSessionState().count >= 1'), 30000, 300)
  await js('window.__e2eStart(2)')
  await waitUntil(async () => await json<boolean>('window.__e2eSessionState().count >= 3'), 60000, 300)
  // 中间标签跑前台 sleep（pane_current_command=sleep ⇒ 忙碌在保）
  const ids = await json<string[]>('window.__e2eIds()')
  const busyId = ids[1]
  backend.write(busyId, 'sleep 300\r')
  await delay(1500)

  const kept = await backend.pruneIdleWindows()
  check('kept-count', kept === 1, `kept=${kept}`)

  // 渲染层：被裁的两个标签进「会话已退出」态，忙碌标签无恙
  await delay(600)
  const st = await json<{ count: number; exited: number }>('window.__e2eSessionState()')
  check('idle-tabs-exited', st.count === 3 && st.exited === 2, JSON.stringify(st))

  // 忙碌标签仍可交互（窗口没被误杀）
  const m = `PRUNE_${randomUUID().slice(0, 6)}`
  let seen = false
  const tap = (_id: string, d: string) => {
    if (d.includes(m)) seen = true
  }
  hub.on('term:data', tap)
  backend.write(busyId, '\u0003') // Ctrl+C 结束 sleep 回到提示符再回显
  await delay(400)
  backend.write(busyId, `echo ${m}\r`)
  check('busy-tab-live', await waitUntil(() => seen, 8000, 200))
  hub.off('term:data', tap)

  // 退出路径同款落盘：sessions.json 只剩忙碌标签
  persistSession()
  const saved = JSON.parse(readFileSync(join(app.getPath('userData'), 'sessions.json'), 'utf8')) as {
    tabs: Array<{ id: string }>
  }
  check(
    'persist-only-busy',
    Array.isArray(saved.tabs) && saved.tabs.length === 1 && saved.tabs[0].id === busyId,
    JSON.stringify(saved.tabs)
  )

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_KEEPPRUNE_RESULT ' + JSON.stringify({ ok: allOk, results }))
  sessionStore.clear()
  await backend.dispose()
  app.exit(allOk ? 0 : 1)
}

// ── 后台终端回归（--e2e-park）──
// ui：关空闲不弹窗、忙碌弹窗的取消/移到后台/恢复/结束、分屏整标签停泊、
//     关程序的取消与只关空闲、开关关掉后直接结束、菜单入口
// seed → no → again：退出时移到后台，下次问一次；选否则开新终端且以后不再问
// seed → yes：选是则只恢复后台标签，不另开空白终端
// front → stay：Ctrl+Shift+Q 同款只关前台，后台进程还在，启动不再询问

export async function runParkSequence(win: BrowserWindow, ctx: SuiteContext, mode: string): Promise<void> {
  const { backend, hub, registry, sessionStore, persistSession, parkPatch, finishForegroundQuit } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string): Promise<T> =>
    JSON.parse(await js<string>(`JSON.stringify(${expr})`)) as T
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_PARK ${mode} ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const dialog = () => js<string>('window.__e2eDialog()')
  // 列表是打开后再向 tmux 现查的。「正在读取…」时行数是 0，不能当成空列表
  const bgState = () =>
    json<{ loading: string; n: number; commands: string[] }>(
      `({
        loading: document.querySelector('[data-dialog="background"] .perm-text')?.textContent ?? '',
        n: document.querySelectorAll('.bg-row').length,
        commands: [...document.querySelectorAll('.bg-command')].map((el) => el.textContent)
      })`
    )
  const waitBg = (n: number) =>
    waitUntil(async () => {
      if ((await dialog()) !== 'background') return false
      const s = await bgState()
      return !s.loading.includes('正在读取') && s.n === n
    }, 8000)
  const tabIds = () => json<string[]>('window.__e2eTabIds()')
  const count = async () => (await json<{ count: number }>('window.__e2eSessionState()')).count
  const sessionFile = () =>
    JSON.parse(readFileSync(join(app.getPath('userData'), 'sessions.json'), 'utf8')) as {
      tabs?: Array<{ id: string }>
      background?: Array<{ id: string }>
      promptRestore?: boolean
    }
  // 提示符钩子（git status 等）会让空闲 shell 在几百毫秒里看起来像在跑。
  // 关空闲标签前先等到探测为闲；若仍撞上，取消弹窗再试
  const closeSettled = async (index: number): Promise<boolean> => {
    for (let i = 0; i < 6; i++) {
      const id = (await tabIds())[index]
      if (!id) return false
      if (await backend.tabBusy(id)) {
        await delay(250)
        continue
      }
      const before = await count()
      await js(`window.__e2eCloseTab(${index})`)
      const closed = await waitUntil(
        async () => (await count()) === before - 1 && (await dialog()) === '',
        1500,
        100
      )
      if (closed) return true
      if ((await dialog()) === 'tab') {
        await js('window.__e2eDialogClick("cancel")')
        await waitUntil(async () => (await dialog()) === '', 2000, 100)
      }
    }
    return false
  }
  const echoTo = async (id: string): Promise<boolean> => {
    const m = `PARK_${randomUUID().slice(0, 6)}`
    let seen = false
    const tap = (_id: string, d: string) => {
      if (d.includes(m)) seen = true
    }
    hub.on('term:data', tap)
    backend.write(id, '\u0003')
    await delay(400)
    backend.write(id, `echo ${m}\r`)
    const ok = await waitUntil(() => seen, 8000, 200)
    hub.off('term:data', tap)
    return ok
  }

  // 等待用户决定是否恢复时，前台按设计没有标签。
  if (mode !== 'yes' && mode !== 'no') {
    await waitUntil(async () => (await count()) >= 1, 30000, 300)
  }

  if (mode === 'ui') {
    await js('window.__e2eStart(1)')
    await waitUntil(async () => (await count()) >= 2, 20000, 300)
    check('idle-no-dialog', await closeSettled(1))

    const idleId = (await tabIds())[0]
    if (!idleId) throw new Error('no tab')
    backend.write(idleId, 'sleep 300\r')
    check('became-busy', await waitUntil(() => backend.tabBusy(idleId), 8000, 200))

    await js('window.__e2eCloseTab(0)')
    check('busy-dialog', await waitUntil(async () => (await dialog()) === 'tab', 5000))
    await js('window.__e2eDialogClick("cancel")')
    check('cancel-keeps', await waitUntil(async () => (await dialog()) === '' && (await count()) === 1, 5000))

    await js('window.__e2eCloseTab(0)')
    await waitUntil(async () => (await dialog()) === 'tab', 5000)
    await js('window.__e2eDialogClick("park")')
    check('parked-away', await waitUntil(async () => (await count()) === 0 && (await dialog()) === '', 8000))

    // 真实菜单入口，而不是只调测试钩子
    await js(`document.querySelector('.newtab-split > .newtab')?.click()`)
    await delay(200)
    await js(`document.querySelector('[data-key="background-terms"]')?.click()`)
    check('menu-opens-list', await waitUntil(async () => (await dialog()) === 'background', 5000))
    check('background-loaded', await waitBg(1))
    const rows = await json<Array<{ command: string; cwd: string }>>('window.__e2eBgRows()')
    check(
      'list-shows-sleep',
      rows.length === 1 && rows[0]!.command === 'sleep' && rows[0]!.cwd.startsWith('/'),
      JSON.stringify(rows)
    )
    const uiReady = (expr: string) => waitUntil(() => js<boolean>(expr), 3000, 40)
    const cleared = "document.activeElement.matches('.bg-filter') && !document.activeElement.value"
    check('bg-initial-focus', await uiReady(cleared))
    await win.webContents.insertText('no-such-terminal')
    check(
      'bg-filter-empty',
      await uiReady(
        "!document.querySelector('.bg-row') && document.querySelector('[data-choice=restore-all]').disabled"
      )
    )
    await pressKey(win, 'Escape')
    check('bg-reset', await uiReady(cleared))
    await win.webContents.insertText('SLEEP')
    check(
      'bg-filter-command',
      await uiReady(
        "document.querySelector('.bg-filter').value==='SLEEP' && document.querySelector('.bg-command')?.textContent==='sleep'"
      )
    )
    await js("document.querySelector('[data-choice=end]').click()")
    check(
      'bg-confirm-safe-focus',
      await uiReady("document.activeElement.matches('[data-choice=cancel-end]')")
    )
    await pressKey(win, 'Escape')
    check(
      'bg-cancel',
      await uiReady(
        "document.activeElement.matches('[data-choice=end]') && document.querySelector('.bg-filter').value==='SLEEP'"
      )
    )
    await pressKey(win, 'Escape')
    check('bg-clear', await uiReady(cleared))
    await js('window.__e2eBgClick(0, "restore")')
    check('restored', await waitUntil(async () => (await count()) === 1 && (await dialog()) === '', 8000))
    const backId = (await tabIds())[0]
    check('restored-live', !!backId && (await echoTo(backId)))

    const profile = registry.list().find((p) => p.available !== false)
    if (!profile || !backId) throw new Error('no profile')
    const paneId = await backend.splitPane(backId, backId, 'h', profile)
    const winId = backend.windowIds().get(backId) ?? ''
    const commands = () =>
      new Promise<string>((resolve) => {
        const desc = backend.describe()
        if (!desc || !winId) return void resolve('')
        execFile(
          'tmux',
          ['-L', desc.socketName, 'list-panes', '-t', winId, '-F', '#{pane_current_command}'],
          { encoding: 'utf8' },
          (_err, stdout) => resolve(stdout ?? '')
        )
      })
    // 新 pane 的 shell 可能还没起来，第一次 sleep 会丢；直到前台命令真是 sleep 再关
    check(
      'split-busy',
      await waitUntil(
        async () => {
          backend.write(paneId, 'sleep 300\r')
          return (await commands()).split('\n').includes('sleep')
        },
        8000,
        300
      )
    )
    await js('window.__e2eCloseTab(0)')
    check('split-dialog', await waitUntil(async () => (await dialog()) === 'tab', 5000))
    await js('window.__e2eDialogClick("park")')
    check('split-parked', await waitUntil(async () => (await count()) === 0, 8000))
    await js('window.__e2eOpenBackground()')
    check(
      'split-listed',
      await waitUntil(async () => {
        if ((await dialog()) !== 'background') return false
        const listed = await json<unknown[]>('window.__e2eBgRows()')
        return listed.length === 1
      }, 8000)
    )
    await js('window.__e2eBgClick(0, "restore")')
    check(
      'split-restored',
      await waitUntil(async () => {
        if ((await count()) !== 1) return false
        const st = await json<{ panes: unknown[] }>('window.__e2eSplitState()')
        return st.panes.length === 2
      }, 8000)
    )

    // Confirm against a separate disposable shell. The restored split must survive.
    await js('window.__e2eStart(1)')
    check('end-seed', await waitUntil(async () => (await count()) === 2, 8000))
    const disposable = (await tabIds())[1]!
    backend.write(disposable, 'sleep 300\r')
    check('end-busy', await waitUntil(() => backend.tabBusy(disposable), 8000, 200))
    await js('window.__e2eCloseTab(1)')
    await waitUntil(async () => (await dialog()) === 'tab', 5000)
    await js('window.__e2eDialogClick("park")')
    await waitUntil(async () => (await count()) === 1 && (await dialog()) === '', 8000)
    await js('window.__e2eOpenBackground()')
    check(
      'end-only-disposable',
      (await waitBg(1)) &&
        (await js<boolean>(
          `document.querySelector('.bg-row')?.dataset.bgId === ${JSON.stringify(disposable)}`
        ))
    )
    await js("document.querySelector('[data-choice=end]').click()")
    // A quick Escape may arrive before the next animation frame. Inspect focus
    // as soon as React re-enables the filter after the destructive action.
    const endFocus = js<boolean>(`new Promise(resolve => {
      const field = document.querySelector('.bg-filter')
      const observer = new MutationObserver(() => {
        if (field.disabled) return
        observer.disconnect()
        resolve(document.activeElement === field)
      })
      observer.observe(field, {attributes:true, attributeFilter:['disabled']})
      setTimeout(() => { observer.disconnect(); resolve(false) }, 8000)
    })`)
    await js("document.querySelector('[data-choice=confirm-end]').click()")
    check('end-focus-on-enable', await endFocus)
    check('end-confirmed', (await waitBg(0)) && (await tabIds())[0] === backId)
    await pressKey(win, 'Escape')
    check('end-close', await waitUntil(async () => (await dialog()) === '', 5000))

    // 两个相邻的空闲标签会同时被关，预先选中前一个以覆盖活动标签迁移。
    await js('window.__e2eStart(2)')
    await waitUntil(async () => (await count()) >= 3, 20000, 300)
    await js("document.querySelectorAll('.tab')[1].click()")
    const newbie = (await tabIds()).at(-1)
    if (newbie)
      check('new-tab-settled', await waitUntil(async () => !(await backend.tabBusy(newbie)), 8000, 200))
    win.close()
    check('quit-dialog', await waitUntil(async () => (await dialog()) === 'quit', 5000))
    await js('window.__e2eDialogClick("cancel")')
    check('quit-cancel', await waitUntil(async () => (await dialog()) === '' && (await count()) === 3, 5000))
    let idleClosed = false
    for (let i = 0; i < 4 && !idleClosed; i++) {
      const idsNow = await tabIds()
      const pending = []
      for (const id of idsNow) if (await backend.tabBusy(id)) pending.push(id)
      // 只留正在 sleep 的那个算忙碌，其余等提示符钩子结束
      if (pending.length !== 1) {
        await delay(300)
        continue
      }
      win.close()
      if (!(await waitUntil(async () => (await dialog()) === 'quit', 5000))) continue
      await js('window.__e2eDialogClick("idle")')
      idleClosed = await waitUntil(async () => (await count()) === 1 && (await dialog()) === '', 3000, 150)
    }
    check('quit-idle', idleClosed)
    const survivor = await json<{ visibleCount: number; focused: number }>('window.__e2eInputState()')
    check(
      'quit-idle-focus',
      (await tabIds())[0] === backId && survivor.visibleCount > 0 && survivor.focused >= 0,
      JSON.stringify(survivor)
    )

    await js('window.__e2eSettings(true)')
    await delay(400)
    await js(`document.querySelector('[data-key="nav-terminal"]')?.click()`)
    await delay(200)
    await js(`document.querySelector('[data-setting="keepSessionOnExit"]')?.click()`)
    await delay(200)
    await js('window.__e2eSettings(false)')
    const still = (await tabIds())[0]
    if (still) backend.write(still, 'sleep 300\r')
    if (still) await waitUntil(() => backend.tabBusy(still), 8000, 200)
    await js('window.__e2eCloseTab(0)')
    check(
      'switch-off-kills',
      await waitUntil(async () => (await count()) === 0 && (await dialog()) === '', 8000)
    )
    await js('window.__e2eOpenBackground()')
    check('switch-off-no-park', await waitBg(0))
  } else if (mode === 'seed' || mode === 'front') {
    await js('window.__e2eStart(1)')
    await waitUntil(async () => (await count()) >= 2, 20000, 300)
    const ids = await tabIds()
    const busyId = ids[0]
    const idleId = ids[1]
    if (!busyId || !idleId) throw new Error('need two tabs')
    backend.write(busyId, 'sleep 300\r')
    check('seed-busy', await waitUntil(() => backend.tabBusy(busyId), 8000, 200))
    // 另一个标签要真闲着再退出。提示符钩子（git status）会让它短暂变成「正在运行」
    check(
      'idle-settled',
      await waitUntil(
        async () => (await backend.tabBusy(busyId)) && !(await backend.tabBusy(idleId)),
        8000,
        150
      )
    )
    if (mode === 'front') backend.park(busyId, parkPatch(busyId))
    await finishForegroundQuit({ parkBusy: mode === 'seed', prompt: mode === 'seed' })
    const saved = sessionFile()
    const bg = saved.background ?? []
    check('saved-background', bg.length === 1 && bg[0]!.id === busyId, JSON.stringify(saved))
    check(
      'saved-no-idle',
      !(saved.tabs ?? []).some((t) => t.id === idleId) && !bg.some((t) => t.id === idleId)
    )
    check('saved-prompt', mode === 'seed' ? saved.promptRestore === true : saved.promptRestore !== true)
  } else if (mode === 'no' || mode === 'yes' || mode === 'again' || mode === 'stay') {
    if (mode === 'yes' || mode === 'no') {
      check('boot-dialog', await waitUntil(async () => (await dialog()) === 'boot', 15000))
      await js(`window.__e2eDialogClick("${mode === 'yes' ? 'yes' : 'no'}")`)
    }
    if (mode === 'yes') {
      check(
        'yes-one-tab',
        await waitUntil(async () => (await count()) === 1 && (await dialog()) === '', 8000)
      )
      await delay(1200)
      check('yes-no-extra', (await count()) === 1)
      await js('window.__e2eOpenBackground()')
      check('yes-background-empty', await waitBg(0))
      const id = (await tabIds())[0]
      check('yes-live', !!id && (await echoTo(id)))
      check('yes-prompt-cleared', sessionFile().promptRestore !== true)
    } else if (mode === 'no') {
      check('no-new-tab', await waitUntil(async () => (await count()) >= 1 && (await dialog()) === '', 8000))
      await js('window.__e2eOpenBackground()')
      check('no-still-background', await waitBg(1))
      const rows = await bgState()
      check('no-command-sleep', rows.commands[0] === 'sleep', JSON.stringify(rows))
      await js('window.__e2eDialogClick("close-list")')
      check('no-prompt-cleared', sessionFile().promptRestore !== true)
      persistSession()
      await backend.dispose({ keep: true })
      const allOk = !results.some((r) => r.startsWith('FAIL:'))
      console.log('E2E_PARK_RESULT ' + JSON.stringify({ ok: allOk, mode, results }))
      app.exit(allOk ? 0 : 1)
      return
    } else {
      check(
        'no-boot-dialog',
        await waitUntil(async () => (await count()) >= 1 && (await dialog()) !== 'boot', 15000)
      )
      await delay(1500)
      check('still-no-boot-dialog', (await dialog()) !== 'boot')
      await js('window.__e2eOpenBackground()')
      check('background-survived', await waitBg(1))
      const rows = await bgState()
      check('background-command', rows.commands[0] === 'sleep', JSON.stringify(rows))
      const before = new Set(await tabIds())
      await js('window.__e2eBgClick(0, "restore")')
      check(
        'restored-from-list',
        await waitUntil(async () => (await tabIds()).some((id) => !before.has(id)), 8000)
      )
      const restored = (await tabIds()).find((id) => !before.has(id))
      check('restored-live', !!restored && (await echoTo(restored ?? '')))
    }
  } else {
    throw new Error(`unknown --e2e-park mode: ${mode}`)
  }

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_PARK_RESULT ' + JSON.stringify({ ok: allOk, mode, results }))
  if (mode !== 'seed' && mode !== 'front') {
    sessionStore.clear()
    await backend.dispose()
  }
  app.exit(allOk ? 0 : 1)
}
