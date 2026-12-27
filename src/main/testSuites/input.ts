import { app, BrowserWindow, clipboard } from 'electron'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { SuiteContext } from './context'
import { delay, argvFlag, waitUntil, typeChars, pressKey, wheel, argvHas } from './helpers'

// Exercise the real startup path without creating a test tab. Check the parsed
// xterm buffer, including rows that arrived before React subscribed to IPC.
export async function runStartupSequence(win: BrowserWindow, { backend }: SuiteContext): Promise<void> {
  const js = (expr: string) => win.webContents.executeJavaScript(expr, true)
  const done = await waitUntil(() => js('window.__e2ePaneHas(0, "BOOT_DONE")'), 10000)
  const rows: { text: string }[] = await js('window.__e2ePaneLinesWith(0, "BOOT_")')
  const ordered =
    rows.length === 6001 &&
    rows.slice(0, -1).every(({ text }, i) => text === 'BOOT_' + String(i + 1).padStart(50, '0'))
  const tabs = await js('window.__e2eTabIds().length')
  await typeChars(win, 'echo bootping')
  await pressKey(win, 'Enter')
  const echo = await waitUntil(
    () => js('window.__e2ePaneLinesWith(0, "bootping").some(row => row.text === "bootping")'),
    4000
  )
  const extraLogin = existsSync(join(app.getPath('home'), 'extra-login'))
  const graphemes = argvHas('--saved-graphemes')
  const widths = await js('window.__e2eWidths(window.__e2eIds()[0]).slice(0, 6).join()')
  const ok = done && ordered && tabs === 1 && echo && !extraLogin && (!graphemes || widths === '2,0,1,2,0,1')
  console.log(
    'E2E_STARTUP_RESULT ' +
      JSON.stringify({ ok, tabs, done, ordered, rows: rows.length, echo, extraLogin, graphemes, widths })
  )
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(ok ? 0 : 1)
  }
}

// ── 真实输入链路回归（--e2e-input）──
// sendInputEvent 派发的是可信事件，走与用户操作相同的输入管线（合成
// el.click()/dispatchEvent 不触发焦点转移，测不出这类回归）。覆盖三处历史缺陷：
// 真实点击标签后焦点应落在终端（曾甩到 body，键盘输入丢失）、Ctrl+Tab 应切换
// 标签且不向 shell 注入 \t（曾整族 Tab 被 xterm cancel() stopPropagation 吞掉）、
// 大流量中文输出不应因 %output 跨 chunk 解码出现 U+FFFD；
// 另覆盖组内广播输入路由：设置门控与 UI 出现、组内双 pane 同达、组外不收、
// 关广播恢复独立输入

interface InputPaneState {
  panes: number
  focused: number
  visible: number
  ae: string
}

export async function runInputSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string): Promise<T> => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_INPUT ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }

  await js('window.__e2eStart(2)')
  await waitUntil(
    async () => await json<boolean>('window.__e2e && window.__e2e.done && window.__e2e.created >= 2'),
    60000
  )
  const state = () => json<InputPaneState>('window.__e2eInputState()')
  const paneHas = (idx: number, sub: string) =>
    json<boolean>(`window.__e2ePaneHas(${idx}, ${JSON.stringify(sub)})`)

  const s0 = await state()
  // 裸启动会自动开一个默认标签，实际标签数 = 1 + __e2eStart(n)；只断言焦点与可见终端一致
  check(
    'boot-focus',
    s0.focused === s0.visible && s0.focused >= 0 && s0.ae.includes('xterm-helper-textarea'),
    JSON.stringify(s0)
  )

  // 1) 真实点击第一个标签：焦点必须随切换落到该终端（曾丢到 body）
  const rect = await json<{ x: number; y: number; width: number; height: number }>(
    'document.querySelectorAll(".tab")[0].getBoundingClientRect()'
  )
  const cx = Math.round(rect.x + rect.width / 2)
  const cy = Math.round(rect.y + rect.height / 2)
  win.webContents.sendInputEvent({ type: 'mouseDown', x: cx, y: cy, button: 'left', clickCount: 1 })
  win.webContents.sendInputEvent({ type: 'mouseUp', x: cx, y: cy, button: 'left', clickCount: 1 })
  await delay(400)
  const s1 = await state()
  check(
    'click-tab-focus',
    s1.visible === 0 && s1.focused === 0 && s1.ae.includes('xterm-helper-textarea'),
    JSON.stringify(s1)
  )

  // 点击后立即打字：回显必须落在被点击的 pane（焦点丢了会打到 body 什么也收不到）。
  // 标记用小写：sendInputEvent 的 keyDown 事件 key 为小写，xterm 以 ev.key 产出字符
  await typeChars(win, 'clickmk')
  await pressKey(win, 'Enter')
  check('click-tab-type', await waitUntil(() => paneHas(0, 'clickmk'), 6000))

  // 2) Ctrl+Tab：切换标签且焦点跟随（曾在终端聚焦时被 xterm 吞掉，\t 打进 shell）
  await pressKey(win, 'Tab', ['ctrl'])
  await delay(400)
  const s2 = await state()
  check(
    'ctrltab-switch',
    s2.visible === 1 && s2.focused === 1 && s2.ae.includes('xterm-helper-textarea'),
    JSON.stringify(s2)
  )
  await typeChars(win, 'tabmk')
  await pressKey(win, 'Enter')
  check('ctrltab-type', await waitUntil(() => paneHas(1, 'tabmk'), 6000))
  check('ctrltab-no-leak', !(await waitUntil(() => paneHas(0, 'tabmk'), 800)), 'pane0 不应收到 pane1 的输入')

  // 3) Ctrl+Shift+Tab 切回
  await pressKey(win, 'Tab', ['ctrl', 'shift'])
  await delay(400)
  const s3 = await state()
  check('ctrlshifttab-back', s3.visible === 0 && s3.focused === 0, JSON.stringify(s3))

  // 4) 大流量中文：backend.send-keys 注入 printf，3000 个「中」= 9KB UTF-8，
  //    必然横跨多个 %output chunk，扫描全部 pane 的 buffer 不应出现 U+FFFD
  const ids = await json<string[]>('window.__e2eIds()')
  backend.write(ids[0], "printf '中%.0s' {1..3000}\r")
  await delay(2500)
  const bad = await json<Array<{ pane: number; line: string }>>('window.__e2eUtf8Bad()')
  check('utf8-clean', bad.length === 0, JSON.stringify(bad))
  backend.write(ids[0], "printf 'LITERAL:%s\\n' '$HOME'\r")
  check(
    'literal-input',
    await waitUntil(() => js<boolean>(`window.__e2ePaneHas(0, 'LITERAL:$HOME')`), 5000, 100)
  )

  // 5) 组内广播：先建组（设置仍关，组头不应有广播开关）→ 真实勾选设置 →
  //    开关出现 → 开广播 → 打字同段输入双达组内两 pane、组外不收 → 关广播恢复独立。
  //    --e2e-input 走隔离 userData：先记录原值，结束时还原
  const menu = async (idx: number, action: string) =>
    (await js<boolean>(`window.__e2eTabMenu && window.__e2eTabMenu(${idx}, '${action}')`)) === true
  // 标签0+1 入同一组（真实右键菜单链路），标签2 留组外作对照
  check(
    'broadcast-group-setup',
    (await menu(0, 'new-group')) && (await menu(0, 'commit-name')) && (await menu(1, 'move'))
  )
  await delay(300)

  const hasBtn = () => js<boolean>('!!document.querySelector(".tabgroup-head .g-broadcast")')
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
  // getSettings 返回 Promise：须由 executeJavaScript 解析，JSON.stringify(Promise) 是 {}
  const prevBroadcast = (await js<{ groupBroadcast: boolean }>('window.api.getSettings()')).groupBroadcast
  if (prevBroadcast) await setViaSettingsPage(false)
  check('broadcast-hidden-when-off', !(await hasBtn()))
  check('broadcast-setting-on', (await setViaSettingsPage(true)) && (await hasBtn()))

  // 开广播：组头开关点亮 + 活跃标签（0，在组内）触发常驻警示徽标。
  // __e2eBroadcastToggle 返回 Promise，须由 executeJavaScript 解析（json 包
  // JSON.stringify 会把 Promise 序列化成 {}）
  const t1 = await js<{ ok: boolean; on: boolean }>('window.__e2eBroadcastToggle()')
  const bs = await json<{ groups: number; badge: boolean }>('window.__e2eBroadcastState()')
  check('broadcast-on', t1.ok && t1.on && bs.groups === 1 && bs.badge, JSON.stringify({ t1, bs }))

  // 真实点击标签0 后打字：sendInputEvent → xterm onData → 广播路由 → 全组
  const r0 = await json<{ x: number; y: number; width: number; height: number }>(
    'document.querySelectorAll(".tab")[0].getBoundingClientRect()'
  )
  const tx = Math.round(r0.x + r0.width / 2)
  const ty = Math.round(r0.y + r0.height / 2)
  win.webContents.sendInputEvent({ type: 'mouseDown', x: tx, y: ty, button: 'left', clickCount: 1 })
  win.webContents.sendInputEvent({ type: 'mouseUp', x: tx, y: ty, button: 'left', clickCount: 1 })
  await delay(400)
  await clipboard.writeText('guarded')
  await pressKey(win, 'V', ['ctrl', 'shift'])
  check('broadcast-preview', await waitUntil(() => js<boolean>("window.__e2eDialog() === 'paste'"), 1800, 50))
  await js(`document.querySelector('[data-dialog=paste] button:nth-child(2)')?.click()`)
  check(
    'broadcast-paste-only-current',
    (await waitUntil(() => paneHas(0, 'guarded'), 2000, 50)) && !(await paneHas(1, 'guarded'))
  )
  await pressKey(win, 'U', ['ctrl'])
  const bm = `bc${randomUUID().slice(0, 5)}`
  await typeChars(win, bm)
  await pressKey(win, 'Enter')
  check(
    'broadcast-fanout',
    await waitUntil(async () => (await paneHas(0, bm)) && (await paneHas(1, bm)), 6000)
  )
  check('broadcast-no-leak', !(await waitUntil(() => paneHas(2, bm), 800)), '组外 pane 不应收到广播')

  // 组内广播只复制键盘输入。鼠标坐标只对发起滚动的 pane 有意义。
  backend.write(
    ids[0],
    "printf '\\033[?1000h\\033[?1006h'; read -rs -d M -t 5; printf '\\033[?1000l\\033[?1006l'; echo WHEEL_$((40+2))\r"
  )
  await waitUntil(() => js<boolean>("!!document.querySelector('.xterm.enable-mouse-events')"), 3000, 100)
  const beforeWheel = ctx.inputCount()
  await wheel(win, -120)
  check(
    'broadcast-wheel-local',
    (await waitUntil(() => paneHas(0, 'WHEEL_42'), 3000, 100)) && ctx.inputCount() === beforeWheel + 1
  )

  // 关广播：打字恢复只进自己的 pane
  const t2 = await js<{ ok: boolean; on: boolean }>('window.__e2eBroadcastToggle()')
  const sm = `sm${randomUUID().slice(0, 5)}`
  await typeChars(win, sm)
  await pressKey(win, 'Enter')
  check(
    'broadcast-off-restore',
    t2.ok &&
      !t2.on &&
      (await waitUntil(() => paneHas(0, sm), 6000)) &&
      !(await waitUntil(() => paneHas(1, sm), 800)),
    JSON.stringify(t2)
  )
  // 组内两端都聚焦新窗格，原窗格和组外标签均不应收到输入。
  await js('window.__e2eBroadcastToggle()')
  await pressKey(win, 'D', ['ctrl', 'shift'])
  await waitUntil(() => js<boolean>('window.__e2eIds().length === 4'), 5000)
  await pressKey(win, 'Tab', ['ctrl'])
  await delay(300)
  await pressKey(win, 'D', ['ctrl', 'shift'])
  await waitUntil(() => js<boolean>('window.__e2eIds().length === 5'), 5000)
  await delay(400)
  const multi = `mp${randomUUID().slice(0, 5)}`
  await typeChars(win, multi)
  await pressKey(win, 'Enter')
  check(
    'broadcast-active-panes',
    (await waitUntil(async () => (await paneHas(3, multi)) && (await paneHas(4, multi)), 6000)) &&
      !(await paneHas(0, multi)) &&
      !(await paneHas(1, multi)) &&
      !(await paneHas(2, multi))
  )
  // 还原用户原设置（主进程 store 直写即可；应用即将退出，渲染层态无需回灌）
  await js(`window.api.setSettings && window.api.setSettings({ groupBroadcast: ${!!prevBroadcast} })`)

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_INPUT_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}

// ── 视口滚动回归（--e2e-scroll）──
// xterm 5.5 Viewport 竞态（机制详见 TermView 自愈注释）的两个症状：程序进出
// alternate screen 时，scrollTop 被 clamp 到 0 的迟到 scroll 事件要么在切回
// normal 后把 ydisp 砸到 0（跳顶，新输出不再跟随），要么在 alt 期间清掉
// isUserScrolling 跟随锁（拉底，看历史的视口被输出逐步拽向底部）。TermView
// 的自愈按特征当场恢复原位；本套件两路断言：贴底态 alt 震荡后仍贴底、真实
// 键盘上滚后的位置在 alt 震荡下原样保留。震荡用 h→tput cup→l 三段式（h 与 l
// 之间隔子进程执行是跳顶的必要条件，实测约 50%/轮命中，30 轮全漏概率约
// 2^-30；拉底症状与进出速度无关，逐轮必检）。标记经 shell 算术展开（echo
// SCR_FLAP_$((30+12))）——命令行回显的是表达式本身，不会提前伪满足 waitUntil
export async function runScrollSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string): Promise<T> => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_SCROLL ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const paneHas = (idx: number, sub: string) =>
    json<boolean>(`window.__e2ePaneHas(${idx}, ${JSON.stringify(sub)})`)

  // 就绪保证：__e2eStart 建 tab 并完成 shell 回返（与 --e2e-input 同款）。裸启动
  // 的 boot tab（idx 0）在全新 userData 下受插件权限弹窗等启动时序影响，输出
  // 链路就绪不可靠（实测早期写入不达），一律用新建的 idx 1 做断言
  await js('window.__e2eStart(1)')
  await waitUntil(
    async () => await json<boolean>('window.__e2e && window.__e2e.done && window.__e2e.created >= 1'),
    60000
  )

  // 基线：填充回滚（远超视口高），确认贴底
  const ids = await json<string[]>('window.__e2eIds()')
  backend.write(ids[1], 'seq 1 400; echo SCR_BASE_$((20+22))\r')
  check('base-marker', await waitUntil(() => paneHas(1, 'SCR_BASE_42'), 15000))
  await delay(400)
  const s0 = await json<{ type: string; ydisp: number; ybase: number }>('window.__e2eScrollState(1)')
  check(
    'base-at-bottom',
    !!s0 && s0.type === 'normal' && s0.ydisp === s0.ybase && s0.ybase > 20,
    JSON.stringify(s0)
  )

  // 真实选区在新增输出时应随行移动，清除后不能留下 DOM 高亮。
  const selection = (action: string) =>
    json<{ text: string; top: number | null | 'gpu' }>(`window.__e2eScrollSelection(1, '${action}')`)
  await selection('select')
  await delay(150)
  const selected = await selection('read')
  check('selection-visible', selected.text === 'SCR_BASE_42' && selected.top !== null)
  backend.write(ids[1], 'echo SCR_MOVED_$((20+22))\r')
  check('selection-scroll', await waitUntil(() => paneHas(1, 'SCR_MOVED_42'), 5000))
  await delay(150)
  const moved = await selection('read')
  check(
    'selection-retained',
    moved.text === 'SCR_BASE_42' &&
      (selected.top === 'gpu' ||
        (typeof selected.top === 'number' && typeof moved.top === 'number' && moved.top < selected.top))
  )
  await selection('clear')
  await delay(150)
  const cleared = await selection('read')
  check('selection-cleared', !cleared.text && (cleared.top === null || cleared.top === 'gpu'))

  // 30 轮快速 alt 进出：自愈后视口必须仍贴底且回滚继续增长（输出在跟随）
  backend.write(
    ids[1],
    "for i in $(seq 1 30); do printf '\\033[?1049h'; tput cup 5 0; printf '\\033[?1049l'; echo f$i; sleep 0.06; done; echo SCR_FLAP1_$((30+12))\r"
  )
  check('flap1-marker', await waitUntil(() => paneHas(1, 'SCR_FLAP1_42'), 30000))
  await delay(500)
  const s1 = await json<{ type: string; ydisp: number; ybase: number }>('window.__e2eScrollState(1)')
  check(
    'flap-stay-bottom',
    !!s1 && s1.type === 'normal' && s1.ydisp === s1.ybase && s1.ybase > s0.ybase,
    JSON.stringify(s1)
  )

  // 真实键盘滚动：Shift+PageUp 是 xterm 键位表的翻页上滚（终端滚动族，xterm
  // 自己消费不下发 shell）。合成滚轮事件在 sendInputEvent 下不可靠（实测不达
  // xterm 的 wheel 处理），键盘通路已被 --e2e-input 验证。该路径完整覆盖自愈的
  // 用户意图链：keydown 先经 customKeyEventHandler 打点 → xterm scrollLines →
  // syncScrollArea 程序化赋值 scrollTop → scroll 事件 → noteScroll 采样已知位置
  const thumbPosition = () =>
    js<number>(`(() => {
      const thumb = [...document.querySelectorAll('.term-scrollbar-thumb')].find(t => t.offsetHeight)
      return thumb ? thumb.getBoundingClientRect().top : -1
    })()`)
  const thumbAtBottom = await thumbPosition()
  await pressKey(win, 'PageUp', ['shift'])
  await delay(200)
  await pressKey(win, 'PageUp', ['shift'])
  await delay(400)
  const s2 = await json<{ type: string; ydisp: number; ybase: number }>('window.__e2eScrollState(1)')
  check('kbd-scroll-up', !!s2 && s2.type === 'normal' && s2.ydisp < s2.ybase, JSON.stringify(s2))
  const thumbAfterScroll = await thumbPosition()
  check('thumb-follows', thumbAfterScroll >= 0 && thumbAfterScroll < thumbAtBottom)

  // 用户位置保留：冷却用户意图窗口后再震荡 20 轮，视口行必须原样不动、底行
  // 继续增长——跳顶被回滚到原行，拉底（跟随锁被清后输出拽视口）也被
  // scrollToLine 拉回原行
  await delay(500)
  backend.write(
    ids[1],
    "for i in $(seq 1 20); do printf '\\033[?1049h'; tput cup 5 0; printf '\\033[?1049l'; echo g$i; sleep 0.06; done; echo SCR_FLAP2_$((20+22))\r"
  )
  check('flap2-marker', await waitUntil(() => paneHas(1, 'SCR_FLAP2_42'), 30000))
  await delay(500)
  const s3 = await json<{ type: string; ydisp: number; ybase: number }>('window.__e2eScrollState(1)')
  check(
    'user-pos-preserved',
    !!s3 && s3.type === 'normal' && s3.ydisp === s2.ydisp && s3.ybase > s2.ybase,
    JSON.stringify({ s2, s3 })
  )

  const inputs = ctx.inputCount()
  await wheel(win, -120)
  check(
    'wheel-scrollback',
    (await waitUntil(() => js<boolean>(`window.__e2eScrollState(1).ydisp < ${s3.ydisp}`), 2000, 100)) &&
      ctx.inputCount() === inputs
  )

  // 模拟 Codex 全屏模式：按所在 tmux 会话的 mouse 选项决定是否请求鼠标上报。
  // cat -v 显示 PTY 实收字节，可区分滚轮（SGR 64/65）和输入历史（方向键）。
  backend.write(
    ids[1],
    [
      'stty -icanon -echo',
      "echo PREVIOUS_$((40+2)); printf '\\033[?1049h\\033[H\\033[?1h\\033[?25l'",
      `if [ "$(tmux display-message -p '#{mouse}')" = 1 ]; then printf '\\033[?1003h\\033[?1006h'; fi`,
      "echo WHEEL_'READY'",
      "stdbuf -o0 head -n1 | cat -v; stty sane; printf '\\033[?1049l\\033[?1l\\033[?25h'; echo EXITED_$((40+2))\r"
    ].join('; ')
  )
  check(
    'wheel-ready',
    await waitUntil(
      async () =>
        (await js<boolean>("window.__e2eScrollState(1).type === 'alternate'")) &&
        (await paneHas(1, 'WHEEL_READY')),
      5000,
      100
    )
  )
  await wheel(win, -120)
  check('wheel-up', (await waitUntil(() => paneHas(1, '^[[<64;'), 2000, 100)) && !(await paneHas(1, '^[[A')))

  // 拉回后台标签会新建 xterm，首次滚轮必须仍能送到原来的全屏程序。
  await js('window.__e2eCloseTab(1)')
  await waitUntil(() => js<boolean>("window.__e2eDialog() === 'tab'"), 5000, 100)
  await js('window.__e2eDialogClick("park")')
  check('wheel-parked', await waitUntil(() => js<boolean>('window.__e2eIds().length === 1'), 5000, 100))
  await js('window.__e2eOpenBackground()')
  await waitUntil(() => js<boolean>('window.__e2eBgRows().length === 1'), 5000, 100)
  await js('window.__e2eBgClick(0, "restore")')
  check('wheel-restored', await waitUntil(() => paneHas(1, 'WHEEL_READY'), 5000, 100))
  check(
    'restore-alternate',
    (await js<boolean>("window.__e2eScrollState(1).type === 'alternate'")) &&
      !(await paneHas(1, 'PREVIOUS_42'))
  )
  await wheel(win, 120)
  check(
    'wheel-down',
    (await waitUntil(() => paneHas(1, '^[[<65;'), 2000, 100)) && !(await paneHas(1, '^[[B'))
  )
  await pressKey(win, 'Up')
  check('wheel-keyboard-history', await waitUntil(() => paneHas(1, '^[OA'), 2000, 100))
  backend.write(ids[1], '\r')
  check(
    'restore-normal',
    (await waitUntil(() => paneHas(1, 'EXITED_42'), 3000, 100)) &&
      (await paneHas(1, 'PREVIOUS_42')) &&
      !(await paneHas(1, 'WHEEL_READY'))
  )

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_SCROLL_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}

// ── IME 提交回归（--e2e-ime）：中文标点/词组经 xterm 原样到达 shell ──
// 修复背景：xterm 5.5 在 keydown 即把 ev.key 发给 PTY 并 preventDefault，对
// Linux IME 提交是双重破坏——fcitx 无预编辑标点（句号/逗号/顿号）的事件形态
// 是 keydown(原键 '.') + keypress('。')，词组整词提交是 keydown(Process/229) +
// input(insertText)，keydown 抢发 ASCII 原键还把这两条通路掐断，实测中文标点
// 全部变成英文。修复：TermView 的 customKeyEventHandler 让无修饰可打印键离开
// keydown 通道（字符统一经 keypress / 229 差量发送）。本套件用 CDP debugger
// 合成与真实 IME 同形的事件流（无 GUI 输入法依赖，无头 CI 可跑）：
// 标点形态 keyDown(原键)+char(中文)、词组形态 keyDown(Process)+insertText、
// 并断言英文 keyDown+char 不再双发（xterm keydown 抢发与 char 的 keypress
// 各发一份，同根源被让位一并消除）
export async function runImeSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string): Promise<T> => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_IME ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }

  await js('window.__e2eStart(1)')
  await waitUntil(
    async () => await json<boolean>('window.__e2e && window.__e2e.done && window.__e2e.created >= 1'),
    60000
  )
  // 打字目标：__e2eStart 新建标签（terms 顺序 idx 1，裸启动标签为 0）
  const paneHas = (sub: string) => json<boolean>(`window.__e2ePaneHas(1, ${JSON.stringify(sub)})`)

  // 新建标签自动聚焦终端；CDP 注入走 webContents 焦点元素，先锚定
  const s0 = await json<{ focused: number; ae: string }>('window.__e2eInputState()')
  check('ime-focus', s0.focused === 1 && s0.ae.includes('xterm-helper-textarea'), JSON.stringify(s0))

  // CDP debugger 与真实键盘/IME 同形（sendInputEvent 对无 vkCode 键派发的
  // DOM 事件 key/code 全空，方向键套件同款结论，这里统一走 debugger）
  const dbg = win.webContents.debugger
  try {
    dbg.attach('1.3')
  } catch {
    // 已附着
  }
  const key = (params: Record<string, unknown>) => dbg.sendCommand('Input.dispatchKeyEvent', params)

  // 1) 中文标点（B 形态）：keyDown 携带原键（fcitx 转换前的 ASCII），char
  //    携带转换后的全角字符。修复前 keydown 抢发 '.'，shell 行出现 ASCII
  const punctKeys = [
    { ascii: '.', code: 'Period', vk: 190, cjk: '。' },
    { ascii: ',', code: 'Comma', vk: 188, cjk: '，' },
    { ascii: '\\', code: 'Backslash', vk: 220, cjk: '、' }
  ]
  for (const k of punctKeys) {
    await key({ type: 'keyDown', key: k.ascii, code: k.code, windowsVirtualKeyCode: k.vk })
    await key({ type: 'char', text: k.cjk })
    await key({ type: 'keyUp', key: k.ascii, code: k.code, windowsVirtualKeyCode: k.vk })
  }
  await delay(400)
  check('ime-punct', await waitUntil(() => paneHas('。，、'), 6000), '中文标点应原样到达 shell')
  check('ime-punct-no-ascii', !(await waitUntil(() => paneHas('.\\\\,'), 600)), '原键 ASCII 序列不应进 shell')

  // 2) IME 文本提交通路：insertText 直接注入（xterm _inputEvent 路径，无
  //    keydown 前缀时接受）。真实 fcitx 的词组形态是 keydown(Process/229)+
  //    input(insertText)，由 CompositionHelper 的 value 差量发送——依赖其
  //    内部 setTimeout(0) 与紧凑事件流的相对时序，CDP 命令的 IPC 间隔无法
  //    稳定复现（真实 IME 下已多轮实测 '世界' 完整到达），此处回归提交通路
  //    本身可达
  await dbg.sendCommand('Input.insertText', { text: '世界' })
  await delay(400)
  check('ime-word', await waitUntil(() => paneHas('世界'), 6000), 'IME 文本提交应到达 shell')

  // 3) Enter（命名键不让位）提交命令行，回显行进入 scrollback
  await key({ type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await key({ type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await delay(300)

  // 4) 英文 keyDown+char：单份到达。修复前 xterm keydown 与 char 的 keypress
  //    各发一份（'qz..' 双发成 'qqzz..'）；前缀 qz 保证双发形态不与原文重叠
  const em = 'qz' + randomUUID().slice(0, 5)
  for (const ch of em) {
    const vk = ch.toUpperCase().charCodeAt(0)
    await key({ type: 'keyDown', key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: vk })
    await key({ type: 'char', text: ch })
    await key({ type: 'keyUp', key: ch, code: `Key${ch.toUpperCase()}`, windowsVirtualKeyCode: vk })
  }
  await delay(400)
  check('ime-ascii', await waitUntil(() => paneHas(em), 6000), '英文应到达 shell')
  check('ime-ascii-single', !(await waitUntil(() => paneHas('qqzz'), 600)), '英文不应双发')

  // 5) Ctrl+U（zsh 行编辑清行）验证 ctrl 组合不让位：仍走 xterm keydown 原
  //    路径发送 0x15。Ctrl+C 不适用——无自定义菜单时 Electron 默认菜单的
  //    copy accelerator 在 browser 层消费该组合，DOM 事件到不了 textarea
  //    （与让位修复无关的既有环境行为，真实按键同为 [Control] 后无 c）
  await delay(200)
  const um = 'zx' + randomUUID().slice(0, 4)
  for (const ch of um) {
    await key({ type: 'char', text: ch })
    await delay(30)
  }
  await delay(300)
  await pressKey(win, 'u', ['ctrl'])
  await delay(300)
  for (const ch of 'ok') {
    await key({ type: 'char', text: ch })
    await delay(30)
  }
  await delay(300)
  check(
    'ime-ctrl-u',
    (await waitUntil(() => paneHas('ok'), 4000)) && !(await waitUntil(() => paneHas(`${um}ok`), 600)),
    `ctrl+u 应清行（um=${um}）`
  )

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_IME_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}

// ── 文件拖入终端回归（--e2e-drop）：dragover/drop → webUtils 路径解析 →
// 单引号转义 → term.paste 注入 ──
// 真实 OS 级拖拽无法合成（XTest 只到 dragover、CDP 无 drop 手势，历次实测
// 结论），套件经 __e2eDropFiles 派发携带合成 File 的 DragEvent，路径解析
// 结果按序预置注入（dropPaths.setDropPathOverride）：合成 File 无真实拖拽
// 元数据，webUtils.getPathForFile 只能返回空串，注入覆盖的仅是「File→路径」
// 这一段桥接（preload 通道），drop 事件处理、转义、paste 注入、广播路由
// 全是真实链路。另覆盖非文件拖拽（纯文本 dataTransfer）安全忽略与注入后
// 焦点归位
export async function runDropSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, root } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string): Promise<T> => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_DROP ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const q = (p: string) => `'${p.replaceAll("'", "'\\''")}'`

  // 0) preload 桥真实可达：合成 File（无拖拽元数据）经 webUtils 解析为空串
  //    ——真实构建的 app 里直调暴露的 pathForFiles，确认桥已暴露、可调，
  //    且「空路径即丢弃」的过滤前提成立
  const bridged = await json<string[]>('window.api.pathForFiles([new File(["x"], "a.txt")])')
  check(
    'drop-bridge',
    Array.isArray(bridged) && bridged.length === 1 && bridged[0] === '',
    JSON.stringify(bridged)
  )

  // 1) 引用纯函数基准：空格字面化、内嵌单引号按 POSIX '\'' 转义
  const q1 = await js<string>(`window.__e2eQuotePath(${JSON.stringify('/tmp/a b.txt')})`)
  check('drop-quote-basic', q1 === q('/tmp/a b.txt'), q1)
  const q2 = await js<string>(`window.__e2eQuotePath(${JSON.stringify("/tmp/it's.txt")})`)
  check('drop-quote-escape', q2 === q("/tmp/it's.txt"), q2)

  // 2) 全链：拖两个路径（带空格 + 带单引号）进新建标签，命令行出现转义串
  await js('window.__e2eStart(1)')
  await waitUntil(
    async () => await json<boolean>('window.__e2e && window.__e2e.done && window.__e2e.created >= 1'),
    60000
  )
  const uid = randomUUID().slice(0, 6)
  const p1 = join(root, `e2e-drop-${uid}`, 'a b.txt')
  const p2 = join(root, `e2e-drop-${uid}`, "it's.txt")
  const expected = `${q(p1)} ${q(p2)}`
  check(
    'drop-dispatch',
    (await js<boolean>(`window.__e2eDropFiles(1, ${JSON.stringify([p1, p2])})`)) === true
  )
  check(
    'drop-multi',
    await waitUntil(() => json<boolean>(`window.__e2ePaneHas(1, ${JSON.stringify(expected)})`), 6000),
    `期望命令行出现 ${expected}`
  )

  // 3) 非文件拖拽（dataTransfer 仅 text/plain）不注入
  const txt = `DROPTEXT${uid}`
  await js(`window.__e2eDropFiles(1, ${JSON.stringify([txt])}, true)`)
  await delay(500)
  check(
    'drop-nonfile-ignored',
    !(await json<boolean>(`window.__e2ePaneHas(1, ${JSON.stringify(txt)})`)),
    '纯文本拖拽不应注入终端'
  )

  // 4) 注入后焦点归位目标终端
  const st = await json<{ focused: number }>('window.__e2eInputState()')
  check('drop-focus', st.focused === 1, JSON.stringify(st))

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_DROP_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}

// ── 终端查找回归（--e2e-search）：Ctrl+Shift+F 真实快捷键通路（sendInputEvent
// 可信事件）开合与再聚焦、匹配计数与 Enter/Shift+Enter 跳转、匹配点埋进
// scrollback 的滚动定位、大小写/正则开关、无匹配文案、Esc 关闭归还焦点（打字
// 回到 shell）、重开预填上次查询词、开框期间 Ctrl+Tab 切标签重跑新终端、
// 焦点不在终端（blur 到 body）时开框——window 单通路须覆盖 ──

interface SearchBoxState {
  open: boolean
  value: string
  counter: string
  caseOn: boolean
  wordOn: boolean
  regexOn: boolean
  inputFocused: boolean
}

export async function runSearchSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string): Promise<T> => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_SEARCH ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const outDir = argvFlag('--e2e-out') ?? join(app.getPath('userData'), 'e2e')
  mkdirSync(outDir, { recursive: true })
  const snap = async (name: string) => {
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    console.log(`E2E_SNAP ${name}`)
  }

  await js('window.__e2eStart(2)')
  await waitUntil(
    async () => await json<boolean>('window.__e2e && window.__e2e.done && window.__e2e.created >= 2'),
    60000
  )
  const ids = await json<string[]>('window.__e2eIds()')
  const paneHas = (idx: number, sub: string) =>
    json<boolean>(`window.__e2ePaneHas(${idx}, ${JSON.stringify(sub)})`)
  const state = () => json<InputPaneState>('window.__e2eInputState()')
  // 可见 pane 的视口滚动位置（scrollback 定位断言用；display:none 的 pane 被排除）
  const vpScroll = () =>
    js<number>(
      `document.querySelector('.content > .tab-view:not([style*="none"]) .xterm-viewport')?.scrollTop ?? -1`
    )

  // 灌内容：tab0 两处匹配埋进 scrollback（162 行输出、视口在底部时两个匹配点
  // 都在视口上方），tab1 一处匹配
  await backend.write(
    ids[0],
    'clear; for i in $(seq 1 60); do echo "filler-a-$i"; done; echo \'SRCH alpha one\'; for i in $(seq 1 60); do echo "filler-b-$i"; done; echo \'SRCH alpha two\'; for i in $(seq 1 40); do echo "filler-c-$i"; done\r'
  )
  check('seed-tab0', await waitUntil(() => paneHas(0, 'SRCH alpha two'), 15000))
  await backend.write(ids[1], "clear; echo 'SRCH beta one'; echo filler-x\r")
  check('seed-tab1', await waitUntil(() => paneHas(1, 'SRCH beta one'), 15000))

  // __e2eStart 的最后建标签成为活跃标签（空提示符），先把标签 0（有内容）
  // 点成活跃：查找框作用于活跃终端，后续断言都以 pane 0 为对象
  const tabRect = await json<{ x: number; y: number; width: number; height: number }>(
    'document.querySelectorAll(".tab")[0].getBoundingClientRect()'
  )
  win.webContents.sendInputEvent({
    type: 'mouseDown',
    x: Math.round(tabRect.x + tabRect.width / 2),
    y: Math.round(tabRect.y + tabRect.height / 2),
    button: 'left',
    clickCount: 1
  })
  win.webContents.sendInputEvent({
    type: 'mouseUp',
    x: Math.round(tabRect.x + tabRect.width / 2),
    y: Math.round(tabRect.y + tabRect.height / 2),
    button: 'left',
    clickCount: 1
  })
  check('activate-tab0', await waitUntil(async () => (await state()).visible === 0, 6000))

  // 1) Ctrl+Shift+F 开框：焦点本在终端（启动自动聚焦），输入框抢焦点
  await pressKey(win, 'F', ['ctrl', 'shift'])
  await delay(300)
  let st = await json<SearchBoxState>('window.__e2eSearchState()')
  check('hotkey-open', st.open && st.inputFocused, JSON.stringify(st))

  // 2) 查询计数（初始 findNext 落在首个匹配，1-based 计数显示）
  st = await js<SearchBoxState>('window.__e2eSearchInput("SRCH alpha")')
  check(
    'query-count',
    st.counter === '1/2',
    `${JSON.stringify(st)} lines=${JSON.stringify(
      await json<Array<{ line: number; text: string }>>('window.__e2ePaneLinesWith(0, "SRCH alpha")')
    )}`
  )
  await snap('01-search-open')

  // 3) Enter 下一个 / Shift+Enter 上一个
  await pressKey(win, 'Enter')
  await delay(300)
  st = await json<SearchBoxState>('window.__e2eSearchState()')
  check('enter-next', st.counter === '2/2', st.counter)
  await pressKey(win, 'Enter', ['shift'])
  await delay(300)
  st = await json<SearchBoxState>('window.__e2eSearchState()')
  check('shift-enter-prev', st.counter === '1/2', st.counter)

  // 4) scrollback 定位：匹配点在视口上方，滚动位置应大幅非零且两次导航落点不同
  const scroll1 = await vpScroll()
  check('scrollback-jump', scroll1 > 50, String(scroll1))
  await pressKey(win, 'Enter')
  await delay(300)
  const scroll2 = await vpScroll()
  check('nav-scroll-moves', Math.abs(scroll2 - scroll1) > 5, `${scroll1} -> ${scroll2}`)

  // 5) 大小写开关：默认不区分（小写查大写内容命中 2 处）。断言只看计数不看
  //    活跃下标：换词后 addon 从当前选区锚定续搜，索引跟随先前位置非恒为 1
  st = await js<SearchBoxState>('window.__e2eSearchInput("srch alpha")')
  check('case-insensitive', st.counter.endsWith('/2'), st.counter)
  st = await js<SearchBoxState>('window.__e2eSearchClick("search-case")')
  check('case-sensitive', st.caseOn && st.counter === '无匹配', JSON.stringify(st))
  st = await js<SearchBoxState>('window.__e2eSearchClick("search-case")')

  // 6) 正则开关：分组表达式命中（字面量形态则必不中，可区分正则真的生效）
  st = await js<SearchBoxState>('window.__e2eSearchClick("search-regex")')
  check('regex-on', st.regexOn, JSON.stringify(st))
  st = await js<SearchBoxState>('window.__e2eSearchInput("SRCH alpha (one|two)")')
  check('regex-count', st.counter.endsWith('/2'), JSON.stringify(st))
  st = await js<SearchBoxState>('window.__e2eSearchClick("search-regex")')

  // 7) 无匹配文案
  st = await js<SearchBoxState>('window.__e2eSearchInput("zzz-qqq-nomatch")')
  check('no-match', st.counter === '无匹配', st.counter)

  // 8) Esc 关闭：框消亡、焦点归还终端、打字回到 shell（查找框不再截获键盘）
  await pressKey(win, 'Escape')
  await delay(300)
  st = await json<SearchBoxState>('window.__e2eSearchState()')
  const inputSt = await state()
  check(
    'esc-close-focus',
    !st.open && inputSt.ae.includes('xterm-helper-textarea'),
    JSON.stringify({ box: st, input: inputSt })
  )
  // 标记避开 srch 字样：大小写不敏感的后续查询不该把它数进来
  await typeChars(win, 'typemk')
  await pressKey(win, 'Enter')
  check('focus-return-type', await waitUntil(() => paneHas(0, 'typemk'), 6000))

  // 9) 重开预填上次查询词且聚焦
  await pressKey(win, 'F', ['ctrl', 'shift'])
  await delay(300)
  st = await json<SearchBoxState>('window.__e2eSearchState()')
  check('reopen-persist', st.open && st.value === 'zzz-qqq-nomatch' && st.inputFocused, JSON.stringify(st))

  // 10) 开框期间 Ctrl+Tab 切标签：搜索在标签 1 重跑（其缓冲区只有一处 SRCH）；
  //     标签 0 侧同样只看计数（选区锚定，活跃下标不定）
  st = await js<SearchBoxState>('window.__e2eSearchInput("SRCH")')
  check('query-tab0', st.counter.endsWith('/2'), st.counter)
  await pressKey(win, 'Tab', ['ctrl'])
  await delay(500)
  check('switch-visible', (await state()).visible === 1)
  st = await json<SearchBoxState>('window.__e2eSearchState()')
  check('switch-tab-rerun', st.counter === '1/1', JSON.stringify(st))
  await snap('02-search-switched')

  // 11) 焦点已随切标签回终端，再按 Ctrl+Shift+F 应收回输入框（而非翻关）
  await pressKey(win, 'F', ['ctrl', 'shift'])
  await delay(300)
  st = await json<SearchBoxState>('window.__e2eSearchState()')
  check('hotkey-refocus', st.open && st.inputFocused, JSON.stringify(st))

  // 12) 焦点不在终端（blur 到 body）时开框：window 单通路覆盖两种焦点情况
  await pressKey(win, 'Escape')
  await delay(300)
  await js('document.activeElement && document.activeElement.blur()')
  await delay(200)
  const blurred = await state()
  await pressKey(win, 'F', ['ctrl', 'shift'])
  await delay(300)
  st = await json<SearchBoxState>('window.__e2eSearchState()')
  check(
    'hotkey-unfocused',
    !blurred.ae.includes('xterm') && st.open && st.inputFocused,
    JSON.stringify({ blurred: blurred.ae, box: st })
  )

  // 13) 框开期间键盘落输入框不落 shell（焦点在输入框，char 事件不进终端）
  st = await js<SearchBoxState>('window.__e2eSearchInput("SRCH beta")')
  await typeChars(win, 'noleak')
  await delay(400)
  st = await json<SearchBoxState>('window.__e2eSearchState()')
  check(
    'input-no-leak',
    st.value === 'SRCH betanoleak' && !(await waitUntil(() => paneHas(1, 'noleak'), 800)),
    JSON.stringify(st)
  )

  // 收尾：Esc 关闭归还焦点
  await pressKey(win, 'Escape')
  await delay(300)

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_SEARCH_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}
