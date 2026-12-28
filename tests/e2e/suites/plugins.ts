import { app, BrowserWindow } from 'electron'
import { createServer, type Server } from 'http'
import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { SuiteContext } from './context'
import { delay, argvFlag, waitUntil, pressKey, argvHas } from './helpers'

// ── 声明式插件回归（--e2e-plugins，环境自备）──
// 断言：manifest 校验的丢弃路径（坏 JSON/未知动作类型/launch 坏引用/重复 id）、
// profile 注入进 ＋ 菜单、term:create 按「插件:局部」id 解析插件 profile（终端
// 真实回显）、面板命令段执行（launch/open-settings）、set-scheme 引用不存在方案
// 时置灰、插件主题包进 themes:list 且可选用（与主题数据化打通）
interface PluginListEntry {
  id: string
  name: string
  profiles: Array<{ id: string; name: string; available?: boolean }>
  commands: Array<{ id: string; label: string }>
  themes: Array<{ id: string; type: string }>
}

export async function runPluginsSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, hub } = ctx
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
    console.log(`E2E_PLUG ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const paneHas = (idx: number, sub: string) =>
    json<boolean>(`window.__e2ePaneHas(${idx}, ${JSON.stringify(sub)})`)
  // 回显到达轮询：echo 经 tmux 控制协议回来有毫秒级延迟
  const waitPane = async (idx: number, sub: string) => {
    for (let i = 0; i < 12; i++) {
      if (await paneHas(idx, sub)) return true
      await delay(250)
    }
    return false
  }

  const prevSettings = await js<{ theme: string; darkTheme: string; lightTheme: string }>(
    'window.api.getSettings()'
  )

  // 1) 注册表集合：坏 JSON 与重复 id 整插件丢弃；e2e-tools 的坏引用命令被丢弃、
  //    好命令保留；profile id 已重写为「插件:局部」并探测 available。
  //    内置插件优先保留，手动安装的条目按目录名排序。
  const plugins = await js<PluginListEntry[]>('window.api.listPlugins()')
  const ids = plugins.map((p) => p.id)
  const tools = plugins.find((p) => p.id === 'e2e-tools')
  const bad = plugins.find((p) => p.id === 'e2e-bad')
  check(
    'plugins-listed',
    ids.includes('files') &&
      ids.filter((id) => id.startsWith('e2e-')).join(',') === 'e2e-bad,e2e-tools' &&
      new Set(ids).size === ids.length &&
      tools?.profiles.length === 1 &&
      tools.profiles[0]?.id === 'e2e-tools:hello' &&
      tools.profiles[0]?.available === true &&
      tools.commands.map((c) => c.id).join(',') === 'run-hello,open-set,bad-scheme' &&
      tools.themes.map((t) => t.id).join(',') === 'e2e-tools/e2e-night' &&
      bad?.commands.length === 0,
    JSON.stringify(plugins.map((p) => ({ id: p.id, cmds: p.commands.map((c) => c.id) })))
  )

  // 2) ＋菜单出现插件 profile（合并视图直通 NewTabMenu），真实点击启动——
  //    走 onNewTab → newTab → term:create（主进程按「插件:局部」id 解析插件
  //    profile），终端真实回显插件命令输出
  const menu = await js<{ open: boolean; items: Array<{ name: string; disabled: boolean }> }>(
    'window.__e2eNewTabToggle()'
  )
  check(
    'menu-plugin-profile',
    menu.open && menu.items.some((i) => i.name.includes('E2E Hello') && !i.disabled),
    JSON.stringify(menu.items.map((i) => i.name))
  )
  const clicked = await js<boolean>(
    `(() => { const el = [...document.querySelectorAll('.menu .menu-item')].find((e) => (e.textContent ?? '').includes('E2E Hello')); if (el) el.click(); return !!el })()`
  )
  const echoed = clicked ? await waitPane(1, 'PLUGIN_READY') : false
  const idsNow = await json<string[]>('window.__e2eIds()')
  const pane1 = await json<string[] | null>('window.__e2ePaneText(1)')
  check(
    'menu-launch-plugin-profile',
    clicked && echoed,
    JSON.stringify({ clicked, ids: idsNow.length, pane1 })
  )

  // 3) 面板命令段：过滤后插件命令可执行、坏引用命令已被丢弃不出现、
  //    set-scheme 引用不存在方案时置灰、零命令插件（e2e-bad）不贡献任何条目
  const before = await json<string[]>('window.__e2eIds()')
  await pressKey(win, 'P', ['ctrl', 'shift'])
  await delay(400)
  const filtered = await js<{ open: boolean; items: Array<{ key: string; disabled: boolean }> }>(
    `window.__e2ePaletteInput(${JSON.stringify('E2E 插件')})`
  )
  const runIdx = filtered.items.findIndex((i) => i.key === 'plugin:e2e-tools:run-hello')
  check(
    'palette-plugin-commands',
    runIdx >= 0 &&
      !filtered.items[runIdx]?.disabled &&
      filtered.items.some((i) => i.key === 'plugin:e2e-tools:open-set') &&
      filtered.items.some((i) => i.key === 'plugin:e2e-tools:bad-scheme' && i.disabled) &&
      !filtered.items.some((i) => i.key.startsWith('plugin:e2e-bad')),
    JSON.stringify(filtered.items.map((i) => [i.key, i.disabled]))
  )
  // launch 动作经真实点击执行：面板关闭、新标签建立、回显到达
  await json(`window.__e2ePaletteClick(${runIdx})`)
  await delay(250)
  const after = await json<string[]>('window.__e2eIds()')
  const echoed2 = await waitPane(2, 'PLUGIN_READY')
  check(
    'palette-launch-exec',
    after.length === before.length + 1 && echoed2,
    JSON.stringify({ before: before.length, after: after.length })
  )
  await snap('01-plugin-launched')

  // 4) open-settings 动作：面板命令打开设置页（走 App 的 setSettingsOpen）
  await pressKey(win, 'P', ['ctrl', 'shift'])
  await delay(400)
  const setFiltered = await js<{ items: Array<{ key: string }> }>(
    `window.__e2ePaletteInput(${JSON.stringify('E2E 插件：打开设置')})`
  )
  const setIdx = setFiltered.items.findIndex((i) => i.key === 'plugin:e2e-tools:open-set')
  await json(`window.__e2ePaletteClick(${setIdx})`)
  await delay(300)
  check(
    'palette-open-settings',
    setIdx >= 0 && (await js<boolean>('!!document.querySelector(".settings")')) === true,
    JSON.stringify(setFiltered.items.map((i) => i.key))
  )

  // 5) 插件主题包：全局 themes:list 不含插件主题（分离供给，渲染层合并）——
  //    判据读设置页下拉的真实呈现（合并视图）：深色下拉有命名空间 id、浅色无；
  //    经真实下拉选用后内联变量与全部终端背景跟随
  const nightInSelect = await js<boolean>(
    `[...document.querySelectorAll('.settings-panel select[data-setting="darkTheme"] option')].some((o) => o.value === 'e2e-tools/e2e-night')`
  )
  const nightNotInLight = await js<boolean>(
    `[...document.querySelectorAll('.settings-panel select[data-setting="lightTheme"] option')].every((o) => o.value !== 'e2e-tools/e2e-night')`
  )
  await js(`window.__e2eScheme('darkTheme', 'e2e-tools/e2e-night')`)
  await delay(300)
  const s = (await json('window.__e2eSchemeState()')) as {
    dataTheme?: string
    vars?: Record<string, string>
    terms?: Array<{ bg: string | null }>
  }
  check(
    'plugin-theme-selectable',
    nightInSelect &&
      nightNotInLight &&
      s.dataTheme === 'dark' &&
      s.vars?.bg === '#0f172a' &&
      (s.terms ?? []).every((t) => t.bg === '#0f172a'),
    JSON.stringify({
      nightInSelect,
      nightNotInLight,
      dataTheme: s.dataTheme,
      vars: s.vars,
      terms: s.terms?.map((t) => t.bg)
    })
  )
  await snap('02-plugin-night')

  // 6) 还原设置并退出（Esc 关设置页，焦点归还终端）
  const final = await js<{ theme: string; darkTheme: string; lightTheme: string }>(
    `window.api.setSettings({ theme: ${JSON.stringify(prevSettings.theme)}, darkTheme: ${JSON.stringify(
      prevSettings.darkTheme
    )}, lightTheme: ${JSON.stringify(prevSettings.lightTheme)} })`
  )
  check(
    'settings-restored',
    final.darkTheme === prevSettings.darkTheme && final.lightTheme === prevSettings.lightTheme,
    JSON.stringify({ final, prevSettings })
  )
  await pressKey(win, 'Escape')
  await delay(200)

  // 快速退出窗口可能先于控制模式的输出帧消失。另批量检查每个窗口退出前的真实数据。
  const instant = ctx.plugins.getProfile('e2e-tools:hello')
  if (!instant) throw Error('missing fixture profile')
  const received = new Set<string>()
  const exited = new Set<string>()
  const observe = (id: string, data: string) => {
    if (!exited.has(id) && data.includes('PLUGIN_READY')) received.add(id)
  }
  const close = (id: string) => {
    exited.add(id)
  }
  hub.on('term:data', observe)
  hub.on('term:exit', close)
  const probes: string[] = []
  try {
    for (let n = 0; n < 140; n++) {
      probes.push((await backend.create(instant)).id)
      await delay(11)
    }
    await waitUntil(() => probes.every((id) => exited.has(id)), 5000, 50)
  } finally {
    hub.off('term:data', observe)
    hub.off('term:exit', close)
  }
  check(
    'instant-output',
    probes.every((id) => received.has(id) && exited.has(id)),
    received.size + '/' + probes.length
  )
  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_PLUG_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}

// ── 代码级插件回归（--e2e-code-plugins，Tier 2 隔离宿主）──
// 覆盖：entry/permissions 字段下发、插件在沙箱 iframe 真实执行（帧桥 RPC）、
// 动态命令进面板并可执行（副作用+建标签）、事件订阅送达、动态主题进设置
// 下拉并生效、宿主 window 无 termManager（隔离方向 1）、插件帧摸不到宿主
// DOM/window.api（隔离方向 2）、逐插件 CSP（未声明/被拒的连接被禁、批准的
// origin 放行）、权限批准弹窗两条路径（允许/拒绝）、语法错误脚本不拖累
// 应用与兄弟插件、目录删除即卸载（注册物与 realm 一并消失）
export async function runCodePluginsSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, plugins } = ctx
  const { E2E_NET_OK_PORT, E2E_NET_BAD_PORT, CODE_UD, writeCodeGoodFixture } = ctx.fixtures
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
    console.log(`E2E_CODE ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const prevSettings = await js<{ theme: string; darkTheme: string; lightTheme: string }>(
    'window.api.getSettings()'
  )

  // 本地 HTTP 上下文：验证逐插件 CSP 的放行/拦截。端口固定——权限批准流依赖
  // 渲染层启动时的 plugins:list 快照（弹窗里的声明列表来自它），端口必须早在
  // 模块初始化的夹具落盘阶段就定死，不能等序列运行时再改写 manifest
  const mkSrv = (port: number, body: string) =>
    new Promise<Server | null>((res) => {
      const srv = createServer((_req, rs) => {
        // 插件帧的 fetch 是跨源请求（tmplug:// → http://127.0.0.1），没有 ACAO
        // 会被 CORS 拒掉——那测的是 CORS 不是 CSP
        rs.setHeader('access-control-allow-origin', '*')
        rs.end(body)
      })
      srv.once('error', () => res(null)) // 端口被占：对应断言自然失败，可读的降级
      srv.listen(port, '127.0.0.1', () => res(srv))
    })
  const okSrv = await mkSrv(E2E_NET_OK_PORT, 'NET_OK')
  const badSrv = await mkSrv(E2E_NET_BAD_PORT, 'NET_BAD')
  const okPort = E2E_NET_OK_PORT
  const badPort = E2E_NET_BAD_PORT

  // 插件帧内执行 JS：经 WebFrameMain 定位 tmplug 帧（executeJavaScript 只进主框架）
  const frameFor = (pid: string) =>
    win.webContents.mainFrame.frames.find((f) => f.url.startsWith(`tmplug://${pid}/`))
  const fjs = async <T>(pid: string, expr: string): Promise<T> => {
    const f = frameFor(pid)
    if (!f) throw new Error(`frame not found: ${pid}`)
    return f.executeJavaScript(expr, true) as Promise<T>
  }

  // 1) entry / permissions 字段：好插件与坏脚本插件都带相对路径（主进程只验
  //    语法与依赖，入口抛错发生在加载期），纯声明插件缺省；codenet 声明的
  //    connect 已随端口改写进入下发数据
  const infos = await js<
    Array<{
      id: string
      entry?: string
      permissions?: { connect?: string[] }
      permDecision?: { decided: boolean }
    }>
  >('window.api.listPlugins()')
  const byId = new Map(infos.map((p) => [p.id, p]))
  check(
    'syntax-rejected',
    !byId.has('e2e-syntax') &&
      (await js<boolean>(
        "window.api.pluginIssues().then(list=>list.some(x=>x.source==='e2e-syntax'&&x.reason==='invalid'))"
      ))
  )
  check(
    'entry-fields',
    byId.get('e2e-codegood')?.entry === 'main.mjs' &&
      byId.get('e2e-codebad')?.entry === 'main.mjs' &&
      byId.get('e2e-plain')?.entry === undefined,
    JSON.stringify(infos.map((p) => ({ id: p.id, entry: p.entry })))
  )
  check(
    'permissions-fields',
    byId.get('e2e-codenet')?.permissions?.connect?.[0] === `http://127.0.0.1:${okPort}` &&
      byId.get('e2e-codenet')?.permDecision?.decided === false &&
      byId.get('e2e-codegood')?.permDecision?.decided === false,
    JSON.stringify({
      codenet: byId.get('e2e-codenet')?.permissions,
      codegood: byId.get('e2e-codegood')?.permDecision
    })
  )

  check(
    'legacy-trust',
    await waitUntil(
      () =>
        js<boolean>(
          "document.querySelector('.perm-card')?.textContent.includes('旧版代码') && !document.querySelector('[title=\"plugin:e2e-codegood\"]')"
        ),
      5000,
      80
    )
  )
  await js("document.querySelector('[data-key=perm-allow]')?.click()")
  const scriptLoaded = await waitUntil(
    async () =>
      (await js<boolean>(
        "document.querySelector('.statusbar')?.textContent?.includes('CODE_SB') ?? false"
      )) === true,
    8000,
    200
  )
  check('script-executed', scriptLoaded)
  await snap('01-code-statusbar')

  // 3) 隔离方向 1：宿主页面不再有 termManager（Tier 2 唯一入口在插件帧内）
  const hostTm = await js<boolean>('window.termManager === undefined')
  check('host-no-termManager', hostTm)

  // 4) 隔离方向 2：插件帧摸不到宿主 DOM 与 window.api，父窗口跨源不可达
  const isoRaw = await fjs<string>(
    'e2e-codegood',
    `JSON.stringify({
      api: typeof window.api !== 'undefined',
      parentSelf: window.parent === window,
      parentDoc: (function () { try { void window.parent.document; return 'leak' } catch (e) { return 'isolated' } })()
    })`
  )
  const iso = JSON.parse(isoRaw) as { api: boolean; parentSelf: boolean; parentDoc: string }
  check('frame-isolated', !iso.api && !iso.parentSelf && iso.parentDoc === 'isolated', JSON.stringify(iso))

  // 5) 权限批准：codenet（允许）→ codenet2（拒绝）两个弹窗依次出现并决策
  const allowShown = await waitUntil(
    async () => (await js<boolean>("!!document.querySelector('[data-key=perm-allow]')")) === true,
    5000,
    200
  )
  check('perm-prompt-allow', allowShown)
  // 用户看见弹窗之后清单发生变化，旧的点击不能批准新增的文件权限。
  const manifest = join(CODE_UD, 'plugins', 'e2e-codenet', 'manifest.json')
  const original = readFileSync(manifest, 'utf8')
  const changed = JSON.parse(original)
  changed.permissions.fs = ['read']
  writeFileSync(manifest, JSON.stringify(changed))
  await js("document.querySelector('[data-key=perm-allow]')?.click()")
  const updated = await waitUntil(
    () => js<boolean>("document.querySelector('.perm-card')?.textContent.includes('读取文件系统') ?? false"),
    3000,
    100
  )
  const undecided = plugins.list().find((p) => p.id === 'e2e-codenet')?.permDecision
  check(
    'stale-permission',
    updated && !undecided?.decided && !undecided?.fsGranted.length && !frameFor('e2e-codenet')
  )
  writeFileSync(manifest, original)
  if (updated) {
    await js("document.querySelector('[data-key=perm-deny]')?.click()")
    await waitUntil(
      () =>
        js<boolean>(
          "document.querySelector('.perm-card strong')?.textContent.includes('网络允许') && !document.querySelector('.perm-card')?.textContent.includes('读取文件系统')"
        ),
      3000,
      100
    )
  }
  await snap('02-perm-allow')
  await js("document.querySelector('[data-key=perm-allow]')?.click()")
  const denyShown = await waitUntil(
    async () =>
      (await js<boolean>(
        "(document.querySelector('.perm-card strong')?.textContent ?? '').includes('E2E 网络拒绝')"
      )) === true,
    5000,
    200
  )
  check('perm-prompt-deny', denyShown)
  await js("document.querySelector('[data-key=perm-deny]')?.click()")
  check(
    'no-background-file-prompt',
    await waitUntil(() => js<boolean>("!document.querySelector('.perm-card')"), 5000, 100)
  )
  const codenetFrame = await waitUntil(async () => frameFor('e2e-codenet') !== undefined, 5000, 200)
  const codenet2Frame = await waitUntil(async () => frameFor('e2e-codenet2') !== undefined, 5000, 200)
  check('perm-frames-mounted', codenetFrame && codenet2Frame)

  // 6) 逐插件 CSP：批准的 origin 放行（fetch 成功且读到测试服务器内容），
  //    未声明的 origin 被拦；拒绝路径（codenet2）全拦；无声明插件（codegood）全拦
  const probe = (port: number) =>
    `fetch('http://127.0.0.1:${port}/x').then((r) => r.text()).then((t) => 'ok:' + t).catch(() => 'blocked')`
  const netOk = await fjs<string>('e2e-codenet', probe(okPort))
  const netBad = await fjs<string>('e2e-codenet', probe(badPort))
  const netDenied = await fjs<string>('e2e-codenet2', probe(badPort))
  const netNoDecl = await fjs<string>('e2e-codegood', probe(okPort))
  check(
    'per-plugin-csp',
    netOk === 'ok:NET_OK' && netBad === 'blocked' && netDenied === 'blocked' && netNoDecl === 'blocked',
    JSON.stringify({ netOk, netBad, netDenied, netNoDecl })
  )

  // 7) 动态命令：面板出现 code: 前缀命令，执行后帧内副作用标记 + 新标签
  const before = await json<string[]>('window.__e2eIds()')
  await pressKey(win, 'P', ['ctrl', 'shift'])
  await delay(400)
  const filtered = await js<{ items: Array<{ key: string; disabled: boolean }> }>(
    `window.__e2ePaletteInput(${JSON.stringify('E2E Code')})`
  )
  const pingIdx = filtered.items.findIndex((i) => i.key === 'code:e2e-codegood:ping')
  check(
    'palette-code-command',
    pingIdx >= 0 && filtered.items[pingIdx]?.disabled !== true,
    JSON.stringify(filtered.items.map((i) => i.key))
  )
  await json(`window.__e2ePaletteClick(${pingIdx})`)
  await delay(300)
  const ran = await fjs<boolean>('e2e-codegood', 'window.__e2eCodeRan === true')
  const after = await json<string[]>('window.__e2eIds()')
  check(
    'command-exec',
    ran && after.length === before.length + 1,
    JSON.stringify({ ran, before: before.length, after: after.length })
  )

  // 8) 事件：tab-created/tab-activated 已送达插件（ping 建的新标签保证有 new: 记录）
  const eventsRaw = await fjs<string[] | undefined>('e2e-codegood', 'window.__e2eCodeEvents')
  const events = Array.isArray(eventsRaw) ? eventsRaw : []
  check(
    'events-delivered',
    events.some((e) => e.startsWith('new:')) && events.some((e) => e.startsWith('act:')),
    JSON.stringify(events)
  )

  // 9) 动态主题：设置页下拉出现命名空间 id（渲染层合并视图），选用后内联
  //    变量与全部终端背景跟随
  await js('window.__e2eSettings(true)')
  await delay(300)
  const dynInSelect = await js<boolean>(
    `[...document.querySelectorAll('.settings-panel select[data-setting="darkTheme"] option')].some((o) => o.value === 'e2e-codegood/dyn')`
  )
  await js(`window.__e2eScheme('darkTheme', 'e2e-codegood/dyn')`)
  await delay(300)
  const st = (await json('window.__e2eSchemeState()')) as {
    dataTheme?: string
    vars?: Record<string, string>
    terms?: Array<{ bg: string | null }>
  }
  check(
    'dynamic-theme-applied',
    dynInSelect &&
      st.dataTheme === 'dark' &&
      st.vars?.bg === '#1a2b3c' &&
      (st.terms ?? []).every((t) => t.bg === '#1a2b3c'),
    JSON.stringify({ dynInSelect, dataTheme: st.dataTheme, vars: st.vars, terms: st.terms?.map((t) => t.bg) })
  )
  await snap('03-code-dyn-theme')

  // 10) 宿主页生产 CSP：连接通道全禁（应用零网络原则的技术强制）
  const fetchRes = await js<string>(
    `fetch('http://127.0.0.1:${badPort}/x').then(() => 'ok').catch(() => 'blocked')`
  )
  check('csp-connect-blocked', fetchRes === 'blocked', fetchRes)

  // 11) 语法错误脚本不拖累：应用存活（本轮 js 调用本身即证明）、纯声明插件的
  //     profile 仍在 ＋ 菜单、好插件注册物仍在（状态栏）
  await pressKey(win, 'Escape')
  await delay(200)
  const menu = await js<{ open: boolean; items: Array<{ name: string; disabled: boolean }> }>(
    'window.__e2eNewTabToggle()'
  )
  const sbStill = await js<string>("document.querySelector('.statusbar')?.textContent ?? ''")
  check(
    'bad-script-contained',
    menu.items.some((i) => i.name.includes('E2E Plain Shell')) && sbStill.includes('CODE_SB'),
    JSON.stringify({ items: menu.items.map((i) => i.name), sbStill })
  )
  await js('window.__e2eNewTabToggle()') // 菜单是 toggle 语义：再点一次关掉，别挡住下面的设置页路径

  // 12) 卸载：删掉 codegood 目录 → 重扫 → 注册物与 iframe 一并消失（Tier 2
  //     的 realm 销毁）；放回目录 → 重扫即恢复（帧重建重新执行）
  await js('window.__e2eSettings(false)')
  rmSync(join(CODE_UD, 'plugins', 'e2e-codegood'), { recursive: true, force: true })
  await js('window.api.listPlugins()')
  await js('window.__e2eSettings(true)') // 设置页打开触发渲染层 refreshProfiles
  await delay(500)
  const gone = await waitUntil(
    async () =>
      (await js<boolean>(
        "!(document.querySelector('.statusbar')?.textContent ?? '').includes('CODE_SB')"
      )) === true && frameFor('e2e-codegood') === undefined,
    5000,
    200
  )
  const goneDiag = gone
    ? ''
    : JSON.stringify({
        sb: await js<string>("document.querySelector('.statusbar')?.textContent ?? ''"),
        frame: frameFor('e2e-codegood')?.url ?? null,
        mainHasCodegood: (await js<Array<{ id: string }>>('window.api.listPlugins()')).some(
          (p) => p.id === 'e2e-codegood'
        ),
        settingsDom: await js<boolean>("!!document.querySelector('.settings')")
      })
  check('plugin-unloaded', gone, goneDiag)
  writeCodeGoodFixture()
  await js('window.__e2eSettings(false)')
  await js('window.api.listPlugins()')
  await js('window.__e2eSettings(true)')
  const back = await waitUntil(
    async () =>
      (await js<boolean>("(document.querySelector('.statusbar')?.textContent ?? '').includes('CODE_SB')")) ===
        true && frameFor('e2e-codegood') !== undefined,
    5000,
    200
  )
  check('plugin-reloaded', back)

  // 13) 管理 UI（设置页此时是开着的——上一节留的）：切到「插件」节，卡片
  //     列表 / 禁用开关（帧与贡献双拆）/ 权限查看与重新询问（弹窗重批→CSP 收紧）
  await js("document.querySelector('[data-key=nav-plugins]')?.click()")
  await delay(300)
  const cards = (await json(`[...document.querySelectorAll('.plugin-card')].map((c) => ({
    id: c.dataset.plugin,
    type: c.querySelector('.plugin-badge')?.textContent ?? '',
    unchecked: !c.querySelector('[data-plugin-enable]')?.checked,
    granted: [...c.querySelectorAll('.plugin-perm-item')]
      .filter((i) => i.querySelector('.plugin-perm-state')?.classList.contains('ok'))
      .map((i) => i.querySelector('code')?.textContent ?? '')
  }))`)) as Array<{ id: string; type: string; unchecked: boolean; granted: string[] }>
  const listed =
    cards.length === infos.length &&
    cards.find((c) => c.id === 'e2e-codegood')?.type === '代码级' &&
    cards.find((c) => c.id === 'e2e-plain')?.type === '声明式' &&
    // 内置官方插件也在卡片列表（代码级徽章）
    cards.find((c) => c.id === 'files')?.type === '代码级' &&
    (cards.find((c) => c.id === 'e2e-codenet')?.granted ?? []).includes(`http://127.0.0.1:${okPort}`) &&
    (cards.find((c) => c.id === 'e2e-codenet2')?.granted ?? []).length === 0
  check('mgmt-listed', listed, JSON.stringify(cards))
  check(
    'broken-plugin-contained',
    await js<boolean>(
      "document.querySelector('.plugin-card[data-plugin=e2e-codebad]')?.dataset.state==='failed' && !document.querySelector('[title=\"plugin:e2e-codebad\"]')"
    )
  )
  await snap('04-plugin-mgmt')

  // IPC 回执可能先于 React 刷新。确认实际开关完成切换后再进行下一次操作。
  const settled = (id: string, checked: boolean) =>
    js<boolean>(
      `document.querySelector('[data-plugin-enable=${id}]:enabled${checked ? ':checked' : ':not(:checked)'}') !== null`
    )

  // 禁用 codegood：帧与注册物双拆（等价卸载），list 回包带 disabled 且贡献清空
  await js("document.querySelector('[data-plugin-enable=e2e-codegood]')?.click()")
  const off = await waitUntil(
    async () =>
      (await js<boolean>(
        "!(document.querySelector('.statusbar')?.textContent ?? '').includes('CODE_SB')"
      )) === true &&
      frameFor('e2e-codegood') === undefined &&
      (await settled('e2e-codegood', false)),
    5000,
    200
  )
  const offList = await js<Array<{ id: string; disabled?: boolean }>>('window.api.listPlugins()')
  const cgOff = offList.find((p) => p.id === 'e2e-codegood')
  // 禁用期间的状态文件快照（持久化实证，mgmt-state-file 一并断言）
  let stateDuring: string[] = []
  try {
    stateDuring = (
      JSON.parse(readFileSync(join(CODE_UD, 'plugin-state.json'), 'utf-8')) as {
        disabled: string[]
      }
    ).disabled
  } catch {
    stateDuring = []
  }
  check('mgmt-disable', off && cgOff?.disabled === true, JSON.stringify({ off, cgOff }))

  // 重新启用：帧重建、注册物恢复
  await js("document.querySelector('[data-plugin-enable=e2e-codegood]')?.click()")
  const on = await waitUntil(
    async () =>
      (await js<boolean>("(document.querySelector('.statusbar')?.textContent ?? '').includes('CODE_SB')")) ===
        true &&
      frameFor('e2e-codegood') !== undefined &&
      (await settled('e2e-codegood', true)),
    5000,
    200
  )
  check('mgmt-reenable', on)

  // 在隔离的配置目录中模拟写入失败，内存和文件都应保留原状态，随后可重试。
  const file = join(CODE_UD, 'plugin-state.json')
  const beforeWrite = readFileSync(file, 'utf8')
  const blocked = file + '.' + process.pid + '.tmp'
  mkdirSync(blocked)
  try {
    await js("document.querySelector('[data-plugin-enable=e2e-plain]')?.click()")
    const failed = await waitUntil(
      async () =>
        (await settled('e2e-plain', true)) &&
        (await js<boolean>("!!document.querySelector('.settings-note[role=alert]')")),
      3000,
      100
    )
    check(
      'mgmt-write-failure',
      failed && !ctx.pluginState.isDisabled('e2e-plain') && readFileSync(file, 'utf8') === beforeWrite
    )
  } finally {
    rmdirSync(blocked)
  }

  // 声明式插件的禁用：贡献（profiles）清空下发，再启用恢复
  await js("document.querySelector('[data-plugin-enable=e2e-plain]')?.click()")
  const plainOff = await waitUntil(
    async () =>
      (await settled('e2e-plain', false)) &&
      (await js<Array<{ id: string; profiles: unknown[] }>>('window.api.listPlugins()')).find(
        (p) => p.id === 'e2e-plain'
      )?.profiles.length === 0,
    5000,
    200
  )
  await js("document.querySelector('[data-plugin-enable=e2e-plain]')?.click()")
  const plainOn = await waitUntil(
    async () =>
      (await settled('e2e-plain', true)) &&
      ((await js<Array<{ id: string; profiles: unknown[] }>>('window.api.listPlugins()')).find(
        (p) => p.id === 'e2e-plain'
      )?.profiles.length ?? 0) > 0,
    5000,
    200
  )
  check('mgmt-declarative', plainOff && plainOn)

  // 重新询问网络权限：清除决策 → 重扫即弹批准框（压在设置页上）→ 拒绝 →
  // 帧重挂后 CSP 收紧（原本放行的 28123 变 blocked）
  await js(
    "document.querySelector('.plugin-card[data-plugin=e2e-codenet] [data-key=plugin-reset-perm]')?.click()"
  )
  const reask = await waitUntil(
    async () => (await js<boolean>("!!document.querySelector('.perm-card')")) === true,
    5000,
    200
  )
  await snap('05-plugin-reask')
  await pressKey(win, 'F6')
  await pressKey(win, 'Escape')
  check(
    'permission-escape-keeps-settings',
    await waitUntil(
      () =>
        js<boolean>(
          "!document.querySelector('#permission-request') && !!document.activeElement.closest('.settings')"
        ),
      4000
    )
  )
  await waitUntil(async () => frameFor('e2e-codenet') !== undefined, 5000, 200)
  await delay(300)
  const netAfter = await fjs<string>('e2e-codenet', probe(okPort))
  const deniedList =
    await js<Array<{ id: string; permDecision?: { decided: boolean; denied?: boolean; granted: string[] } }>>(
      'window.api.listPlugins()'
    )
  const cnPerm = deniedList.find((p) => p.id === 'e2e-codenet')?.permDecision
  check(
    'mgmt-reset-perm',
    reask &&
      netAfter === 'blocked' &&
      cnPerm?.decided === true &&
      cnPerm?.denied === true &&
      !cnPerm.granted.length,
    JSON.stringify({ reask, netAfter, cnPerm })
  )

  // 状态文件：禁用期间含 codegood、恢复后清干净（全部启用）
  let stateFinal: string[] = []
  try {
    stateFinal = (
      JSON.parse(readFileSync(join(CODE_UD, 'plugin-state.json'), 'utf-8')) as {
        disabled: string[]
      }
    ).disabled
  } catch {
    stateFinal = []
  }
  check(
    'mgmt-state-file',
    stateDuring.includes('e2e-codegood') &&
      !stateFinal.includes('e2e-codegood') &&
      !stateFinal.includes('e2e-plain'),
    JSON.stringify({ stateDuring, stateFinal })
  )

  // 14) 还原设置并退出
  await js('window.__e2eSettings(false)')
  const final = await js<{ theme: string; darkTheme: string; lightTheme: string }>(
    `window.api.setSettings({ theme: ${JSON.stringify(prevSettings.theme)}, darkTheme: ${JSON.stringify(
      prevSettings.darkTheme
    )}, lightTheme: ${JSON.stringify(prevSettings.lightTheme)} })`
  )
  check(
    'settings-restored',
    final.darkTheme === prevSettings.darkTheme && final.lightTheme === prevSettings.lightTheme,
    JSON.stringify({ final, prevSettings })
  )

  okSrv?.close()
  badSrv?.close()
  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_CODE_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}
