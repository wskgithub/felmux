import { app, BrowserWindow } from 'electron'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { listAgents } from '../../../src/main/settings/agents'
import type { SuiteContext } from './context'
import { delay, argvFlag, waitUntil, pressKey, argvHas } from './helpers'

// ── profile 可用性运行中刷新回归（--e2e-profile-refresh，环境自备）──
// 预置：隔离 userData + profiles.json（含 PATH 上不存在的假 shell 条目），PATH
// 前插一个空「安装目录」；运行中把假 shell 写进该目录即模拟「装了新 shell」，
// 删除即卸载。断言：主进程每次 profiles:list 重探、＋菜单/命令面板打开时渲染层
// 重拉、新装内建 shell 补齐、变化落盘。期望集由主进程同一 PATH/fs 现算，机器无关

interface ProfListEntry {
  id: string
  name: string
  command?: string
  available?: boolean
}

// 与 profiles.ts 的 SHELL_CANDIDATES 对应（测试本地常量，随 gate 一起被剥离）
const PROF_BUILTIN_IDS: Array<[id: string, command: string]> = [
  ['bash', 'bash'],
  ['zsh', 'zsh'],
  ['fish', 'fish'],
  ['pwsh', 'pwsh'],
  ['docker-sh', 'docker']
]

export async function runProfileRefreshSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const { PROF_UD, PROF_BIN } = ctx.fixtures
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
    console.log(`E2E_PROF ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const listProfiles = () => js<ProfListEntry[]>('window.api.listProfiles()')
  const menu = () =>
    js<{ open: boolean; items: Array<{ name: string; disabled: boolean }> }>('window.__e2eNewTabToggle()')
  // 主进程视角的期望集：内建候选里 command 在本进程 PATH 上的条目（与
  // profiles.ts 的 findOnPath 同逻辑；本套件启动时已把 PROF_BIN 前插进 PATH）
  const onPath = (cmd: string) =>
    (process.env.PATH ?? '').split(':').some((d) => d && existsSync(join(d, cmd)))
  const expectedBuiltins = PROF_BUILTIN_IDS.filter(([, cmd]) => onPath(cmd)).map(([id]) => id)

  // 1) 启动态：假 shell 未装（安装目录为空）→ available=false；bash 真 installed
  const boot = await listProfiles()
  check(
    'boot-grayed',
    boot.some((p) => p.id === 'e2e-sh' && p.available === false) &&
      boot.some((p) => p.id === 'bash' && p.available === true),
    JSON.stringify(boot.map((p) => [p.id, p.available]))
  )

  // 2) ＋菜单里该条目置灰（渲染层初始态；设置入口行健在）
  let m = await menu()
  check(
    'menu-open-grayed',
    m.open &&
      m.items.some((i) => i.name.includes('E2E Shell') && i.disabled) &&
      m.items.some((i) => i.name.includes('设置')),
    JSON.stringify(m)
  )
  await menu() // 关闭

  // 3) handler 级重探（不经 UI）：写入假 shell 模拟安装，直接 invoke 即变可用
  //    ——证明 profiles:list 每次重探，而不是只有启动 load 探一次
  writeFileSync(join(PROF_BIN, 'e2e-fake-sh'), '')
  const afterInstall = await listProfiles()
  check(
    'handler-reprobe',
    afterInstall.some((p) => p.id === 'e2e-sh' && p.available === true),
    JSON.stringify(afterInstall.find((p) => p.id === 'e2e-sh'))
  )

  // 4) 菜单重开解灰：渲染层持有的是第 2 步的旧列表，打开瞬间 onOpenMenu 重拉生效
  m = await menu()
  check(
    'menu-refresh-ungray',
    m.open && m.items.some((i) => i.name.includes('E2E Shell') && !i.disabled),
    JSON.stringify(m.items)
  )
  await snap('01-installed-ungrayed')
  await menu() // 关闭

  // 5) 内建补齐：本机已装但预置列表缺条的内建 shell（如 zsh/docker）被 refresh 补上
  const merged = await listProfiles()
  const ids = new Set(merged.map((p) => p.id))
  check(
    'builtin-merged',
    expectedBuiltins.every((id) => ids.has(id)),
    `have=[${[...ids]}] want=[${expectedBuiltins}]`
  )

  // 6) 变化落盘：profiles.json 出现 available 翻转与补齐条目（仅变化时回写）
  const disk = JSON.parse(readFileSync(join(PROF_UD, 'profiles.json'), 'utf-8')) as {
    profiles: ProfListEntry[]
  }
  check(
    'persisted',
    disk.profiles.some((p) => p.id === 'e2e-sh' && p.available === true) &&
      expectedBuiltins.every((id) => disk.profiles.some((p) => p.id === id)),
    JSON.stringify(disk.profiles.map((p) => [p.id, p.available]))
  )

  // 7) 卸载模拟：删掉假 shell 后菜单重开又置灰（渲染态随每次打开刷新，非一次性）
  rmSync(join(PROF_BIN, 'e2e-fake-sh'))
  m = await menu()
  check(
    'menu-regray-after-rm',
    m.open && m.items.some((i) => i.name.includes('E2E Shell') && i.disabled),
    JSON.stringify(m.items.find((i) => i.name.includes('E2E Shell')))
  )
  await menu() // 关闭

  // 8) 命令面板同源刷新：面板打开也会重拉（App 的 paletteOpen effect），
  //    不可用条目不进 profile 命令——过滤 'E2E' 应无 new-tab:e2e-sh
  await pressKey(win, 'P', ['ctrl', 'shift'])
  await delay(400)
  const pal = await json<{ open: boolean }>('window.__e2ePaletteState()')
  check('palette-open', pal.open)
  const filtered = await js<{ items: Array<{ key: string }> }>(
    `window.__e2ePaletteInput(${JSON.stringify('E2E')})`
  )
  check(
    'palette-excludes-unavailable',
    !filtered.items.some((i) => i.key === 'new-tab:e2e-sh'),
    JSON.stringify(filtered.items.map((i) => i.key))
  )
  await pressKey(win, 'Escape')
  await delay(200)

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_PROF_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}

// ── 自定义配色回归（--e2e-themes，环境自备）──
// 预置：隔离 userData + themes 目录夹具（好深/浅各一、坏 JSON、坏颜色字段、
// 保留字 id、非法文件名）。断言：加载器的丢弃路径、设置页深浅双选择器、
// 内联 CSS 变量覆盖与级联继承、xterm 调色板「partial 显式合并」语义（未声明
// 键继承内建而非 xterm 默认）、深浅两端独立切换、坏 id 防御回退、preapply 缓存
export async function runThemesSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const { THEMES_UD } = ctx.fixtures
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
    console.log(`E2E_THEME ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const schemeState = () => json<Record<string, unknown>>('window.__e2eSchemeState()')
  const term = async () => {
    const s = (await schemeState()) as {
      dataTheme?: string
      vars?: Record<string, string>
      terms?: Array<{ id: string; bg: string | null; green: string | null; red: string | null }>
    }
    return s.terms?.[0]
  }

  const prevSettings = await js<{ theme: string; darkTheme: string; lightTheme: string }>(
    'window.api.getSettings()'
  )

  // 1) 启动默认：深色 + 内建 Mocha，无内联变量（走 :root 级联），红绿均为 Mocha 值
  let s = (await schemeState()) as {
    dataTheme: string
    vars: Record<string, string>
    terms: Array<{ bg: string | null }>
  }
  let t = await term()
  check(
    'boot-default-mocha',
    s.dataTheme === 'dark' &&
      s.vars.bg === '' &&
      s.vars.accent === '' &&
      t?.bg === '#1e1e2e' &&
      t?.green === '#a6e3a1' &&
      t?.red === '#f38ba8',
    JSON.stringify({ dataTheme: s.dataTheme, vars: s.vars, t })
  )

  // 2) 加载器集合：内建 2 + 好文件 3；坏 JSON/保留字/非法文件名整文件丢弃；
  //    坏颜色值字段级丢弃（badcolor 的 ui 只剩 accent、terminal 整段没了）。
  //    注意 listThemes 返回 Promise：走 js（awaitPromise 解包），不能套 JSON.stringify
  interface ThemeListEntry {
    id: string
    name: string
    type: string
    ui?: Record<string, string>
    terminal?: Record<string, string>
  }
  const themes = await js<ThemeListEntry[]>('window.api.listThemes()')
  const ids = themes.map((x) => x.id)
  const badcolor = themes.find((x) => x.id === 'e2e-badcolor')
  check(
    'themes-listed',
    ids.filter((id) => id === 'mocha').length === 1 &&
      ['latte', 'e2e-dusk', 'e2e-paper', 'e2e-badcolor'].every((id) => ids.includes(id)) &&
      !ids.includes('e2e-broken') &&
      !ids.some((id) => id.includes(' ')) &&
      badcolor?.ui !== undefined &&
      Object.keys(badcolor.ui).join(',') === 'accent' &&
      badcolor.ui.accent === '#89b4fa' &&
      badcolor.terminal === undefined,
    JSON.stringify(ids)
  )

  // 3) 设置页双选择器：按 type 过滤分组，主题控件按设置键定位
  await js('window.__e2eSettings(true)')
  await delay(300)
  const themeModes = await json<string[]>(
    `[...document.querySelectorAll('[data-setting="theme"] button')].map(o=>o.dataset.mode)`
  )
  const darkOptions = await json<string[]>(
    `[...document.querySelectorAll('.settings-panel select[data-setting="darkTheme"] option')].map(o=>o.value)`
  )
  const lightOptions = await json<string[]>(
    `[...document.querySelectorAll('.settings-panel select[data-setting="lightTheme"] option')].map(o=>o.value)`
  )
  check(
    'scheme-selects',
    JSON.stringify(themeModes) === JSON.stringify(['dark', 'light', 'system']) &&
      darkOptions.includes('mocha') &&
      darkOptions.includes('e2e-dusk') &&
      !darkOptions.includes('e2e-paper') &&
      lightOptions.includes('latte') &&
      lightOptions.includes('e2e-paper') &&
      !lightOptions.includes('e2e-dusk'),
    JSON.stringify({ themeModes, darkOptions, lightOptions })
  )

  // 4) 应用自定义深色：声明的变量走内联覆盖，未声明的 surface 仍空（级联继承
  //    内建基线）；终端背景/绿为方案值，未声明的红继承 Mocha——partial 合并语义
  await js(`window.__e2eScheme('darkTheme', 'e2e-dusk')`)
  await delay(300)
  s = (await schemeState()) as typeof s
  t = await term()
  check(
    'dusk-applied',
    s.dataTheme === 'dark' &&
      s.vars.bg === '#26251f' &&
      s.vars.accent === '#d8a657' &&
      s.vars.surface === '' &&
      t?.bg === '#26251f' &&
      t?.green === '#a9b665' &&
      t?.red === '#f38ba8',
    JSON.stringify({ vars: s.vars, t })
  )
  await snap('01-dusk')

  // 5) 深浅两端独立：切浅色端用 paper，深色端的 dusk 选择不受影响；
  //    切回深色时 dusk 恢复（跟随系统切换的通路同款）
  await js(`window.__e2eTheme('light')`)
  await delay(300)
  await js(`window.__e2eScheme('lightTheme', 'e2e-paper')`)
  await delay(300)
  s = (await schemeState()) as typeof s
  t = await term()
  check(
    'paper-light-independent',
    s.dataTheme === 'light' && s.vars.bg === '#f5f0e8' && s.vars.accent === '#8f5e15' && t?.bg === '#f5f0e8',
    JSON.stringify({ dataTheme: s.dataTheme, vars: s.vars, t })
  )
  await snap('02-paper-light')
  await js(`window.__e2eTheme('dark')`)
  await delay(300)
  s = (await schemeState()) as typeof s
  check('dusk-restored', s.dataTheme === 'dark' && s.vars.bg === '#26251f', JSON.stringify(s.vars))

  // 6) preapply 缓存：dusk 生效中，localStorage 里深/浅两侧各存了对应方案的 ui
  //    变量表，供下次启动同步预应用防首帧闪内建色
  const cached = await json<{ dark?: Record<string, string> | null; light?: Record<string, string> | null }>(
    `JSON.parse(localStorage.getItem('tm.schemeVars') ?? '{}')`
  )
  check(
    'preapply-cache',
    cached.dark?.bg === '#26251f' && cached.dark?.accent === '#d8a657' && cached.light?.bg === '#f5f0e8',
    JSON.stringify(cached)
  )

  // 7) 防御回退（真实路径）：选中 dusk 后主题文件被删，重开设置页触发重扫——
  //    pickScheme 找不到存的 id，回退该侧内建（内联变量清空、调色板回 Mocha），
  //    下拉出现「未找到，已回退内建」占位项而不是空白
  rmSync(join(THEMES_UD, 'themes', 'e2e-dusk.json'))
  await pressKey(win, 'Escape')
  await delay(250)
  await js('window.__e2eSettings(true)')
  await delay(450)
  s = (await schemeState()) as typeof s
  t = await term()
  const staleOption = await json<string>(
    `document.querySelector('.settings-panel select[data-setting="darkTheme"] option')?.textContent ?? ''`
  )
  check(
    'deleted-file-fallback',
    s.dataTheme === 'dark' && s.vars.bg === '' && t?.bg === '#1e1e2e' && staleOption.includes('未找到'),
    JSON.stringify({ vars: s.vars, t, staleOption })
  )

  // 8) 还原设置（settings:set 全链路回写）并关闭设置页；同样返回 Promise，走 js
  const final = await js<{ theme: string; darkTheme: string; lightTheme: string }>(
    `window.api.setSettings({ theme: ${JSON.stringify(prevSettings.theme)}, darkTheme: ${JSON.stringify(
      prevSettings.darkTheme
    )}, lightTheme: ${JSON.stringify(prevSettings.lightTheme)} })`
  )
  check(
    'settings-restored',
    final.theme === prevSettings.theme &&
      final.darkTheme === prevSettings.darkTheme &&
      final.lightTheme === prevSettings.lightTheme,
    JSON.stringify({ final, prevSettings })
  )
  await pressKey(win, 'Escape')
  await delay(200)

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_THEME_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}

/** --e2e-agents：AI Agent 子菜单 + 自发现 + 启动链路回归。夹具见 AGENTS_UD
    （fake-claude 假 agent + 预写 settings），启动命令行须带
    测试目录和假 agent 走真实 CLI 冷启动排队链路 */
export async function runAgentsSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, settingsStore } = ctx
  const { AGENTS_UD } = ctx.fixtures
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string): Promise<T> => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_AGENTS ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const sess = () => json<{ count: number; titles: string[] }>('window.__e2eSessionState()')
  const paneHas = (idx: number, sub: string) =>
    json<boolean>(`window.__e2ePaneHas(${idx}, ${JSON.stringify(sub)})`)

  // 1) CLI 冷启动：--open-dir + --agent 排队 → cli:ready 取走 → launchAgent 分支。
  // 带排队目录的启动不开默认标签也不走会话恢复，首个标签即 agent（标题 = agent 名）
  check('cold-cli-tab', await waitUntil(async () => (await sess()).count === 1, 20000))
  check('cold-cli-title', (await sess()).titles[0] === 'FakeAgent')
  check('cold-cli-marker', await waitUntil(() => paneHas(0, 'AGENT_FAKE_READY'), 10000))

  // 2) 主进程自发现语义：fake 可用（解析到绝对路径）/坏命令不可用/内置在列。
  // 机器上真装了哪些 agent 不可控，断言只落在 fake 与设置项上
  const entries = listAgents(settingsStore.get())
  const fake = entries.find((e) => e.id === 'c-fake')
  const bad = entries.find((e) => e.id === 'c-bad')
  check('list-fake-available', !!fake?.available && (fake.resolvedPath ?? '').includes('fake-claude'))
  check('list-bad-missing', bad?.available === false)
  check(
    'list-builtin-present',
    entries.some((e) => e.id === 'gemini' && e.builtIn)
  )

  // 3) 终端右键子菜单：fake 在列，未安装的 c-bad 与被隐藏的 gemini 不在，管理入口在。
  //    （__e2eAgentMenuState 返回 Promise，须用 js 直取经 executeJavaScript await，
  //    走 json() 会被 JSON.stringify(Promise) 吃成 {}）
  const menu = await js<{ open: boolean; items: Array<{ key: string; label: string }> }>(
    'window.__e2eAgentMenuState()'
  )
  const keys = menu.items.map((i) => i.key)
  check(
    'menu-sub-items',
    menu.open &&
      keys.includes('agent-c-fake') &&
      !keys.includes('agent-c-bad') &&
      !keys.includes('agent-gemini') &&
      keys.includes('agent-manage'),
    JSON.stringify(menu.items)
  )

  // 4) 子菜单点击启动：cwd 取右键 pane 的 pane_current_path（此处 = AGENTS_UD），
  //    新标签出现且 fake 输出标记
  check('menu-launch-click', await js<boolean>('window.__e2eTermMenu("agent-c-fake", "agent-menu")'))
  check('menu-launch-tab', await waitUntil(async () => (await sess()).count === 2, 15000))
  check('menu-launch-title', (await sess()).titles[1] === 'FakeAgent')
  check('menu-launch-marker', await waitUntil(() => paneHas(1, 'AGENT_FAKE_READY'), 10000))

  // 5) 键盘导航：父项 ArrowRight 展开；首个 Escape 只收子菜单；再 Escape 收整个菜单
  const nav = await js<{ opened: boolean; subGone: boolean; menuAlive: boolean; menuGone: boolean }>(
    'window.__e2eAgentMenuKeys()'
  )
  check('menu-keyboard', nav.opened && nav.subGone && nav.menuAlive && nav.menuGone, JSON.stringify(nav))

  // 6) 管理…入口 → 设置页 AI Agent 区块（导航项 + 内置行 + 两条预写自定义行）
  check('manage-open', await js<boolean>('window.__e2eTermMenu("agent-manage", "agent-menu")'))
  check(
    'manage-section',
    await waitUntil(
      () =>
        js<boolean>(`!!document.querySelector('.settings-nav-item[data-key="nav-agents"]') &&
        !!document.querySelector('.agent-row[data-key="agent-gemini"] .agent-path') &&
        document.querySelectorAll('.agent-row').length === ${entries.filter((a) => a.builtIn).length} &&
        document.querySelectorAll('.agent-custom-row').length === 2`),
      3000
    )
  )

  // 宽/窄布局都要锁定开关和状态列。点击截断的命令路径不能更改显示偏好。
  const aligned = await js<boolean>(`(() => {
    const panel = document.querySelector('.settings-panel')
    const rows = [...document.querySelectorAll('.agent-row')]
    const column = selector => rows.map(row => row.querySelector(selector).getBoundingClientRect().left)
    const same = xs => Math.max(...xs) - Math.min(...xs) < 1
    const check = () => panel.scrollWidth <= panel.clientWidth + 1 &&
      same(column('.switch')) && same(column('.agent-status'))
    const wide = check()
    panel.style.maxWidth = '480px'
    const narrow = check()
    panel.style.removeProperty('max-width')
    return wide && narrow
  })()`)
  check('agent-columns', aligned)
  const path = await js<boolean>(`(() => {
    const row = document.querySelector('.agent-row[data-key="agent-gemini"]')
    const path = row.querySelector('.agent-path')
    const input = row.querySelector('input')
    path.click()
    return row.dataset.state === 'ready' && !input.checked &&
      path.scrollWidth > path.clientWidth && path.title === path.textContent &&
      path.title.endsWith('/bin/gemini') && input.getAttribute('aria-label').includes('Gemini CLI')
  })()`)
  check('agent-path-independent', path)

  // 7) 隐藏开关全链路：取消隐藏 gemini（DOM → onChange → settings:set → 主进程 store）
  await js('document.querySelector(\'input[data-setting="agent-visible-gemini"]\')?.click()')
  await delay(300)
  check('unhide-persisted', !settingsStore.get().hiddenAgents.includes('gemini'))
  await js('window.__e2eSettings(false)')
  await delay(200)

  // 8) 自定义 agent 添加全链路：设置页填名/命令 → 提交 → 主进程 store + 子菜单出现
  await js('window.__e2eSettings(true)')
  await delay(300)
  const added = await js<{ ok: boolean; id: string }>('window.__e2eAgentCustomAdd()')
  await delay(300)
  const stored = settingsStore.get().customAgents.find((c) => c.id === added.id)
  check('custom-add-persisted', !!stored && stored.name === 'E2E新增' && stored.argv[0] === 'fake-claude')
  await js('window.__e2eSettings(false)')
  await delay(200)
  // 编辑已有行时，暂时无效的文本不能覆盖磁盘上的最后有效配置。
  await js('window.__e2eSettings(true)')
  await delay(300)
  const openAgent = async () => {
    await js(`document.querySelector('.settings-nav-item[data-key="nav-agents"]').click()`)
    await delay(200)
  }
  await openAgent()
  const selector = JSON.stringify('.agent-custom-row[data-id="' + added.id + '"] .agent-cmd-input')
  for (const [scenario, cmd] of [
    ['empty', ''],
    ['quoted', 'fake-claude "demo"']
  ]) {
    await js(`(() => {
      const el=document.querySelector(${selector})
      el.focus()
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(cmd)})
      el.dispatchEvent(new Event('input',{bubbles:true}))
    })()`)
    await delay(90)
    await js(`document.querySelector(${selector}).blur()`)
    await delay(250)
    check(
      'invalid-' + scenario,
      !!(await js("document.querySelector('.agent-error')!==null")) &&
        settingsStore.get().customAgents.some((c) => c.id === added.id && c.argv[0] === 'fake-claude')
    )
  }
  await js('window.__e2eSettings(false)')
  await delay(180)
  await js('window.__e2eSettings(true)')
  await delay(300)
  await openAgent()
  check(
    'restore-valid-editor',
    await js<boolean>(`document.querySelector(${selector})?.value==='fake-claude'`)
  )
  await js('window.__e2eSettings(false)')
  await delay(200)
  // 子菜单出现与否有异步刷新（settings:set → 主进程 sanitize 回包 → refreshAgents），
  // 轮询直到新增条目出现或超时取末次快照
  let menu2 = { items: [] as Array<{ key: string; label: string }> }
  for (let i = 0; i < 16 && !menu2.items.some((x) => x.key === `agent-${added.id}`); i++) {
    menu2 = await js<{ items: Array<{ key: string; label: string }> }>('window.__e2eAgentMenuState()')
    if (menu2.items.some((x) => x.key === `agent-${added.id}`)) break
    await delay(250)
  }
  const addedItem = menu2.items.find((i) => i.key === `agent-${added.id}`)
  check('custom-add-in-menu', !!addedItem && addedItem.label === 'E2E新增', JSON.stringify(menu2.items))

  // 9) CLI 热投递（second-instance 同款出口：就绪后直接推 cli:open-dir）
  win.webContents.send('cli:open-dir', { dir: AGENTS_UD, agentId: 'c-fake' })
  check('hot-cli-tab', await waitUntil(async () => (await sess()).count === 3, 15000))
  check('hot-cli-title', (await sess()).titles[2] === 'FakeAgent')
  check('hot-cli-marker', await waitUntil(() => paneHas(2, 'AGENT_FAKE_READY'), 10000))

  // 10) 解析失败回退：不存在的 agent id → 该目录普通终端标签（标题为目录名）
  win.webContents.send('cli:open-dir', { dir: AGENTS_UD, agentId: 'no-such-agent' })
  check('fallback-tab', await waitUntil(async () => (await sess()).count === 4, 15000))
  check('fallback-title', (await sess()).titles[3] === 'e2e-agents-ud')
  const agentId = await js<string>('window.__e2eTabIds()[2]')
  const newPane = await js<string>(
    `window.api.splitPane(${JSON.stringify(agentId)}, ${JSON.stringify(agentId)}, 'h')`
  )
  check(
    'agent-split',
    await waitUntil(
      () =>
        js<boolean>(
          `window.__e2ePaneHas(window.__e2eIds().indexOf(${JSON.stringify(newPane)}), 'AGENT_FAKE_READY')`
        ),
      8000
    )
  )

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_AGENTS_RESULT ' + JSON.stringify({ ok: allOk, results }))
  await backend.dispose()
  app.exit(allOk ? 0 : 1)
}
