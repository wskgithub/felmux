import { tr, language, setLanguage, systemLanguage } from '../shared/i18n'
import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, nativeTheme, Notification, protocol, screen, shell } from 'electron'
import { execFile } from 'child_process'
import appIcon from '../../build/icon.png?asset'
import { memoryIsLow } from '../shared/idleTabs'
import { resolveFileLink } from './fileLink'
import { OutputQueue } from './outputQueue'
import { EventEmitter } from 'events'
import { prepareTests } from './testRunner'
import { constants, statSync } from 'fs'
import { access, readFile, realpath, stat, writeFile } from 'fs/promises'
import { extname, isAbsolute, join, resolve } from 'path'
import { sshProfile } from '../shared/ssh'
import { findOnPath, ProfileRegistry, type Profile } from './profiles'
import { SettingsStore, listMonospaceFonts } from './settings'
import { agentName, listAgents, resolveAgent } from './agents'
import { SessionStore } from './session'
import { ThemeRegistry } from './themes'
import {parsePackage,summary as packageSummary} from './pluginPackages'
import {PluginMarket} from './pluginMarket'
import catalog from '../../examples/catalog.json'
import compareFiles from '../../examples/diff-viewer.tmplugin?raw'
import projectTasks from '../../examples/project-tasks.tmplugin?raw'
import testExplorer from '../../examples/test-explorer.tmplugin?raw'
import textSample from '../../examples/text-stats.tmplugin?raw'
import examplePlugin from '../../examples/focus-timer.tmplugin?raw'
import {readGit,readSystem} from './pluginInsights'
import { PluginRegistry } from './plugins'
import { PluginPermStore } from './pluginPerms'
import { PluginStateStore } from './pluginState'
import { forgetFolder, pluginFsCall, type PluginFsDeps } from './pluginFs'
import { registerTmplugProtocol } from './pluginProtocol'
import { TmuxBackend, type TermInfo } from './tmux'
import type { StartupState, SessionStart, OpenDirRequest, SessionTab, SessionUiSync, TabGroup } from '../shared/types'

// No application menu on Linux. Avoid building Electron's default menus
// before creating the window and intercepting Alt shortcuts used by shells.
Menu.setApplicationMenu(null)
// Bound the renderer's young-generation allocation during tab bursts. Leave
// custom V8 flags intact and do not cap scrollback or the long-lived heap.
if (!app.commandLine.hasSwitch('js-flags')) {
  app.commandLine.appendSwitch('js-flags', '--max-semi-space-size=8')
}
const registry = new ProfileRegistry()
const settingsStore = new SettingsStore()
const sessionStore = new SessionStore()
const themes = new ThemeRegistry()
// 权限决策存储先建（list() 要附决策状态），whenReady 里 load
const pluginPerms = new PluginPermStore()
// 管理 UI 的禁用态存储（list() 的贡献过滤收口在这里）
const pluginState = new PluginStateStore()
const plugins = new PluginRegistry(pluginPerms, pluginState, process.argv.includes('--safe-plugins'))
// fs gate 的依赖面：插件活跃性 = 存在于当前扫描结果且未被禁用（getDir 以
// 扫描结果为准，isDisabled 是管理 UI 的持久禁用态）
const fsDeps: PluginFsDeps = {
  pluginActive: (id) => !!plugins.getDir(id) && !pluginState.isDisabled(id),
  declaredFs: (id) => plugins.declaredFs(id),
  effectiveFs: (id) => plugins.effectiveFs(id),
  grant: (id) => plugins.fileGrant(id),
  selectFolder: async (id) => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isFocused()) return
    const choice = await dialog.showOpenDialog(mainWindow, {
      title: tr('为插件「{0}」选择只读目录', id), properties: ['openDirectory']
    })
    return choice.canceled ? undefined : choice.filePaths[0]
  },
  selectTextFile: async (id) => {
    if (!mainWindow || mainWindow.isDestroyed() || !mainWindow.isFocused()) return
    const choice = await dialog.showOpenDialog(mainWindow, {
      title: tr('为插件「{0}」选择一个文本文件', id), properties: ['openFile']
    })
    return choice.canceled ? undefined : choice.filePaths[0]
  }
}
// hub：主进程内分发终端事件（基准测试监听），同时转发给渲染进程
const hub = new EventEmitter()
hub.setMaxListeners(200)
const output = new OutputQueue((channel, ...args) => {
  if (!mainWindow || mainWindow.isDestroyed() || restoringView) return
  const contents = mainWindow.webContents
  if (!contents.isDestroyed() && !contents.isCrashed()) contents.send(channel, ...args)
})
const backend = new TmuxBackend(
  (channel, ...args) => {
    hub.emit(channel, ...args)
    output.forward(channel, ...args)
  },
  // 回滚行数单一来源：tmux history-limit 下发与回放抓取行数都读它
  () => settingsStore.get().scrollbackLines,
  () => settingsStore.get(),
  (profile) => plugins.getProfile(profile.id) === profile
)
// 后台里的进程自己退出：从存档拿掉。退出流程中的 kill 会自己落盘，这里不抢
hub.on('background:closed', () => {
  if (!closeFinished) persistSession()
})
hub.on('session:reconciled', () => persistSession())

let mainWindow: BrowserWindow | null = null
let panelKeys=new Set<string>()
ipcMain.on('plugins:panel-keys',(e,keys:unknown)=>{
  if(e.sender!==mainWindow?.webContents||e.senderFrame!==e.sender.mainFrame)return
  if(Array.isArray(keys)&&keys.length<=8&&keys.every(s=>typeof s==='string'&&s.length<64))panelKeys=new Set(keys)
})

// 外部目录请求（CLI --open-dir= / 第二次启动）的排队区：
// 渲染层 session:restore 之前先入队，之后就绪后直接推送，避免事件丢失。
// agentId 存在 = 在该目录启动指定 agent（Nautilus 子菜单 / CLI --agent=）
const pendingOpenDirs: OpenDirRequest[] = []
let rendererReady = false
let freshBackend: Promise<boolean> | undefined
let restoringView = false

// ── tmplug://：代码级插件（L3）的资源协议 ──
// tmplug://<pluginId>/<相对路径> → 插件目录内白名单类型文件。standard 使 URL
// 规范解析、每插件独立 origin（Tier 2 沙箱 iframe 的隔离地基）；corsEnabled
// 使 scheme 可作 CORS 请求目标——module 脚本（<script type="module">）的取数
// 一律按 CORS 模式走，file:// 页面加载 tmplug:// 即跨源，没有该特权时浏览器
// 直接判模块加载失败（响应头 ACAO 也无济于事）。scheme 注册必须早于 app
// ready（故在模块顶层），handle 在 whenReady 挂
protocol.registerSchemesAsPrivileged([
  { scheme: 'tmplug', privileges: { standard: true, corsEnabled: true } }
])

/** 校验外部传入的目录：必须是已存在的本地目录，否则无效（回退 profile.cwd/homedir） */
function existingDir(p: unknown): string | undefined {
  if (typeof p !== 'string' || !p || /[\r\n]/.test(p)) return undefined
  const abs = resolve(p)
  try {
    return statSync(abs).isDirectory() ? abs : undefined
  } catch {
    return undefined
  }
}

// 省略目录才使用默认值。明确指定目录时先检查可进入性，避免 tmux 自行回退到 HOME。
async function requiredDir(path: unknown): Promise<string> {
  if (typeof path !== 'string' || !isAbsolute(path) || /[\r\n\0]/.test(path)) throw Error(tr('请提供有效的绝对路径'))
  const dir = await realpath(path)
  if (!(await stat(dir)).isDirectory()) throw Error(tr('不是目录'))
  await access(dir, constants.X_OK)
  return dir
}

function focusMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const win = mainWindow
  if (win.isMinimized()) win.restore()
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', () => {
      if (win.isDestroyed()) return
      win.show()
      win.focus()
    })
  } else {
    win.show()
    win.focus()
  }
}

// Linux(X11) 原生标题栏的深浅由 mutter 按客户窗口的 _GTK_THEME_VARIANT 属性绘制，
// Electron 只在创建窗口时（darkTheme）写它，运行中切主题装饰不会跟随；
// 实测 mutter 对该属性热生效，这里在主题变化时用 xprop 补写。
// xprop 缺失 / Wayland 等场景静默跳过，标题栏退化为随下次启动生效
function syncTitleBarVariant(win: BrowserWindow, dark: boolean): void {
  if (process.platform !== 'linux' || !process.env.DISPLAY) return
  try {
    const xid = win.getNativeWindowHandle().readUInt32LE(0)
    execFile(
      'xprop',
      ['-id', String(xid), '-f', '_GTK_THEME_VARIANT', '8u', '-set', '_GTK_THEME_VARIANT', dark ? 'dark' : 'light'],
      () => undefined
    )
  } catch {
    // 句柄不可用时放弃，装饰随下次启动
  }
}

function enqueueOpenDir(raw: string | undefined, agentId?: string): void {
  const dir = existingDir(raw)
  if (!dir) return
  const req: OpenDirRequest = agentId ? { dir, agentId } : { dir }
  if (rendererReady && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cli:open-dir', req)
  } else {
    pendingOpenDirs.push(req)
  }
}

/** agent 解析失败时的系统通知：Nautilus 侧探测与主进程此刻的 PATH 视角可能
    不一致（或刚被卸载），点击不能无声无效——回退已开普通终端，这里说明原因 */
function notifyAgentFallback(name: string): void {
  try {
    if (!Notification.isSupported()) return
    new Notification({ title: 'Felmux', body: tr('未找到 {0} 命令，已在该目录打开普通终端', name) }).show()
  } catch {
    // 通知失败不影响回退动作本身
  }
}

/** agent 回退标签用的默认 profile：与渲染层 newTab 的默认选择同规则
（settings.defaultProfileId 优先，失效取首个可用） */
function defaultProfileForFallback(): Profile {
  const s = settingsStore.get()
  const def = s.defaultProfileId ? registry.get(s.defaultProfileId) : undefined
  return (
    (def && def.available !== false ? def : undefined) ??
    registry.list().find((p) => p.available !== false) ??
    registry.list()[0] ?? { id: 'sh', name: 'sh', command: '/bin/sh' }
  )
}

// 外链统一出口：只放行网页协议交给系统浏览器；file:// 等其他 scheme 交给
// 外部处理器没有收益只有面（终端里的 URL 点击与 window.open 走同一白名单）
function openExternalHttp(raw: string): void {
  try {
    const u = new URL(raw)
    if (u.protocol === 'http:' || u.protocol === 'https:') void shell.openExternal(u.href)
  } catch {
    // 非法 URL：静默拒绝
  }
}

function createWindow(): void {
  const dark = nativeTheme.shouldUseDarkColors
  const wayland = process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland'
  // On small Wayland outputs, the minimum plus client-side decorations can
  // exceed a fullscreen configure. Weston then disconnects the client. Allow
  // space for the frame (44 DIP with Electron on Weston) on either axis.
  const areas = wayland ? screen.getAllDisplays().map((display) => display.workAreaSize) : []
  const minimum = (axis: 'width' | 'height', preferred: number) =>
    areas.reduce((limit, area) => area[axis] > 64 ? Math.min(limit, area[axis] - 64) : limit, preferred)
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    icon: appIcon,
    minWidth: minimum('width', 720),
    minHeight: minimum('height', 480),
    backgroundColor: dark ? '#1e1e2e' : '#eff1f5',
    darkTheme: dark, // Linux 原生标题栏随深浅主题，避免亮暗错配（创建时定死，随 themeSource 走）
    show: false,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      // 沙箱可用：preload 只用 contextBridge/ipcRenderer（沙箱化 preload 均支持），
      // 没有理由放着 OS 级隔离不用
      sandbox: true
    }
  })

  // autoHideMenuBar 下 Alt+F 等 readline 组合键仍会打开 Electron 的默认菜单，
  // 夺走后续按键。移除菜单，仅保留常用缩放键，Ctrl+Shift+- (Ctrl+_) 留给 shell。
  mainWindow.removeMenu()
  const contents = mainWindow.webContents
  let failures: number[] = []
  contents.on('render-process-gone', (_e, details) => {
    if (closeFinished || finishing || details.reason === 'clean-exit' || contents.isDestroyed()) return
    rendererReady = false
    restoringView = true
    output.reset()
    failures = failures.filter((at) => Date.now() - at < 60000)
    if (failures.length >= 3) {
      dialog.showErrorBox(tr('终端界面连续中断'), tr('已停止自动重载。原 tmux 任务仍可能存活，请检查本机资源后重新打开应用。'))
      return
    }
    failures.push(Date.now())
    persistSession()
    const live = backend.restartView()
    const byId = new Map(live.map((t) => [t.id, t]))
    const ordered: TermInfo[] = []
    for (const t of lastSync?.tabs ?? []) {
      const item = byId.get(t.id)
      if (item) ordered.push({ ...item, title: t.title, pinned: t.pinned, groupId: t.groupId })
      byId.delete(t.id)
    }
    restoredTabs = [...ordered, ...byId.values()]
    interruptedTabs = sessionStore.get()?.tabs ?? []
    if (!interruptedTabs.length) interruptedTabs = restoredTabs.map((t) => ({ ...t, windowId: backend.windowIds().get(t.id)! }))
    setTimeout(() => { if (!contents.isDestroyed() && !finishing && !closeFinished) contents.reload() }, failures.length * 250)
  })
  contents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || input.meta || input.isComposing) return
    // Cross-origin panel keyboard events do not bubble into the host. Match
    // only native input against the active terminal profile's global shortcuts.
    if ((input.control||input.alt||input.shift) && contents.focusedFrame?.url.startsWith('tmplug://')) {
      const key=/^(Key[A-Z]|Digit[0-9])$/.test(input.code)?input.code.slice(-1):
        input.key.length===1?input.key.toUpperCase():input.key
      const chord=(input.control?'Ctrl+':'')+(input.alt?'Alt+':'')+(input.shift?'Shift+':'')+key
      if(panelKeys.has(chord)){
        e.preventDefault()
        if(!input.isAutoRepeat)contents.send('plugins:panel-shortcut',chord)
        return
      }
    }
    if (!input.control || input.alt) return
    if (!['+', '=', '-', '0'].includes(input.key)) return
    e.preventDefault()
    const step = input.key === '-' ? -1 : 1
    contents.setZoomLevel(input.key === '0' ? 0 : Math.max(-3, Math.min(5, contents.getZoomLevel() + step)))
  })

  // Wayland 合成器可能要窗口先映射才给出首帧。一直等 ready-to-show 会让
  // 首次启动停在后台。页面加载完即可映射，后续重载不抢回已最小化的窗口。
  const win = mainWindow
  if (wayland) {
    contents.once('did-finish-load', () => {
      if (!win.isDestroyed()) win.show()
    })
  } else {
    win.once('ready-to-show', () => win.show())
  }
  mainWindow.on('closed', () => (mainWindow = null))
  // 关窗先问。隔离测试沿用「窗口关掉就 dispose」，不插对话框
  mainWindow.on('close', (e) => {
    if (closeFinished || (isolatedRun && !testRun?.testClose)) return
    e.preventDefault()
    void considerQuit()
  })
  // 有效深浅变化（设置切换或系统深浅切换）时同步标题栏装饰
  nativeTheme.on('updated', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      syncTitleBarVariant(mainWindow, nativeTheme.shouldUseDarkColors)
    }
  })
  mainWindow.webContents.on('console-message', (_e, _level, message) => {
    if (__E2E__ && process.env.E2E_DEBUG) console.log('[renderer]', message)
  })
  mainWindow.webContents.setWindowOpenHandler((details) => {
    openExternalHttp(details.url)
    return { action: 'deny' }
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

let inputEventsAtMain = 0

// ── 会话保持：渲染层最后上报的 UI 态（标签顺序/固定/分组/改名/活跃），主进程
// 与后端 windowId 对账后落盘 sessions.json。isolatedRun（smoke/e2e）不读写，
// 避免测试进程污染真实会话 ──
let lastSync: SessionUiSync | null = null
// 附着恢复的标签（backend.start 的返回值），渲染层启动时经 session:restore 拉取
let restoredTabs: TermInfo[] | null = null
// 正常退出先将保留项转入 background 并清空 tabs。仍登记在前台的窗口来自中断的会话。
let interruptedTabs: SessionTab[] = []
// 后端就绪 promise：session:restore 必须等它（渲染层 load 与后端附着并行，
// 抢跑会拿到 null 误走裸启动）
let backendStarted: Promise<TermInfo[]> | null = null

/** 组装并落盘当前会话：前台标签顺序/UI 态取 lastSync（渲染层权威），窗口映射取后端
    实况；后台标签取停泊快照（含分组，前台把组剪掉后仍写得回）。两边都空才清记录。
    prompt 缺省沿用存档里的值，退出路径用显式参数覆盖 */
function persistSession(opts?: { promptRestore?: boolean; exiting?: Set<string>; parking?: string }): boolean {
  if (isolatedRun && !testRun?.multi) return true
  if (closeFinished || (finishing && !opts?.exiting)) return false
  const desc = backend.describe()
  // 尚未附着或控制通道中断都不能证明旧会话已经结束。
  if (!desc) return !opts?.parking && !opts?.exiting?.size
  const winIds = backend.windowIds()
  const tabs: SessionTab[] = []
  const seen = new Set<string>()
  for (const t of lastSync?.tabs ?? []) {
    const w = winIds.get(t.id)
    if (!w || seen.has(t.id)) continue
    seen.add(t.id)
    tabs.push({ ...t, windowId: w })
  }
  for (const [id, w] of winIds) {
    if (seen.has(id)) continue
    const info = backend.tabInfo(id)
    if (info) tabs.push({ ...info, windowId: w })
  }
  const parked = backend.backgroundSnapshot()
  const background = parked.map((p) => p.tab)
  if (opts?.parking) {
    const i = tabs.findIndex((t) => t.id === opts.parking)
    if (i < 0) return false
    background.push(...tabs.splice(i, 1))
  }
  if (opts?.exiting) {
    // 先提交退出后的目标状态，成功后才允许关闭窗口或断开控制连接。
    for (const t of tabs) if (opts.exiting.has(t.id)) background.push(t)
    tabs.length = 0
  }
  if (tabs.length === 0 && background.length === 0) return sessionStore.clear()
  const groupMap = new Map<string, TabGroup>()
  for (const g of lastSync?.groups ?? []) groupMap.set(g.id, g)
  for (const p of parked) if (p.group) groupMap.set(p.group.id, p.group)
  const referenced = new Set(
    [...tabs, ...background].map((t) => t.groupId).filter((g): g is string => !!g)
  )
  const groups = [...groupMap.values()].filter((g) => referenced.has(g.id))
  const sync = lastSync
  const activeId =
    tabs.length === 0
      ? ''
      : sync && tabs.some((t) => t.id === sync.activeId)
        ? sync.activeId
        : tabs[0]!.id
  const promptRestore = opts?.promptRestore ?? sessionStore.get()?.promptRestore ?? false
  return sessionStore.update({ ...desc, tabs, background, groups, activeId, promptRestore })
}

/** 停泊一个前台标签时用的 UI 快照：标题/固定/分组以渲染层上报为准 */
function parkPatch(id: string): {
  title?: string
  color?: string
  pinned?: boolean
  groupId?: string
  renamed: boolean
  group?: TabGroup
} {
  const t = lastSync?.tabs.find((x) => x.id === id)
  const group = t?.groupId ? lastSync?.groups.find((g) => g.id === t.groupId) : undefined
  return {
    title: t?.title,
    color: t?.color,
    pinned: t?.pinned,
    groupId: t?.groupId,
    renamed: !!t?.renamed,
    group
  }
}

// 关窗确认进行中：避免连点关闭把对话框堆起来。用户取消或只关空闲标签后清掉
let quitPrompting = false
// 退出路径已经自己 dispose 过：第二次 close / window-all-closed 不再杀后台
let closeFinished = false
let finishing = false

async function finishForegroundQuit(opts: { parkBusy: boolean; prompt: boolean }): Promise<void> {
  // 断线时不能把未确认的窗口当作已结束，也不能用空快照覆盖可恢复的会话。
  if (backend.disconnected) return backend.dispose({ keep: true })
  const { busy, idle } = await backend.classifyForeground()
  if (backend.disconnected) return backend.dispose({ keep: true })
  const exiting = new Set(opts.parkBusy ? busy : [])
  const keep = exiting.size > 0 || backend.backgroundCount() > 0
  if (!persistSession({ promptRestore: opts.prompt, exiting }) && keep) {
    throw new Error(tr('无法保存后台会话，请检查配置目录的写入权限和磁盘空间。'))
  }
  for (const id of [...idle, ...busy]) {
    if (exiting.has(id)) backend.park(id, parkPatch(id))
    else backend.kill(id, { silent: true })
  }
  await backend.dispose({ keep })
}

// 退出流程只允许一个进行中。保存失败时不关闭任何终端，让用户能重试。
async function quitForeground(parkBusy = false): Promise<void> {
  if (closeFinished || finishing) return
  finishing = true
  try {
    await finishForegroundQuit({ parkBusy, prompt: parkBusy })
    closeFinished = true
    mainWindow?.close()
  } catch (e) {
    console.error('[session] quit cancelled:', e)
    dialog.showErrorBox(tr('无法退出，终端已保留'), e instanceof Error ? e.message : String(e))
  } finally {
    finishing = false
    quitPrompting = false
  }
}

async function considerQuit(explicit = false): Promise<void> {
  if (quitPrompting || finishing || closeFinished) return
  quitPrompting = true
  if (backend.disconnected) return quitForeground()
  await backendStarted?.catch(() => undefined)
  if ((explicit || settingsStore.get().keepSessionOnExit) && (await backend.classifyForeground()).busy.length) {
    mainWindow?.webContents.send('session:quit-prompt')
    return
  }
  await quitForeground()
}

function agentProfile(agentId: string): Profile | undefined {
  const resolved = resolveAgent(agentId, settingsStore.get())
  if (!resolved) return undefined
  return {
    id: `agent:${agentId}`,
    name: resolved.name,
    command: resolved.argv[0],
    args: resolved.argv.slice(1)
  }
}

function resolveProfile(id: string): Profile | undefined {
  const connection = settingsStore.get().connections.find((c) => c.id === id)
  if (connection) return sshProfile(connection, findOnPath('ssh'))
  return registry.get(id) ?? plugins.getProfile(id) ??
    (id.startsWith('agent:') ? agentProfile(id.slice(6)) : undefined)
}

// 只检查当前窗格的本地目录。避免继承启动应用时外层仓库的定位变量。
const gitCache = new Map<string, { expires: number; pending: ReturnType<typeof gitProject> }>()

async function projectInfo(id: string, git: boolean) {
  const cwd = await backend.paneCwdOf(id) ?? ''
  if (!git || !cwd || !isAbsolute(cwd)) return { cwd }
  const cached = gitCache.get(cwd)
  if (cached && Date.now() < cached.expires) return cached.pending
  if (gitCache.size >= 128) gitCache.delete(gitCache.keys().next().value!)
  const pending = gitProject(cwd)
  gitCache.set(cwd, { expires: Date.now() + 2000, pending })
  return pending
}

async function gitProject(cwd: string) {
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR']) delete env[key]
  const read = (...args: string[]) => new Promise<string>((resolve) => {
    execFile('git', ['-C', cwd, ...args], { env, timeout: 1200, maxBuffer: 16384 },
      (error, output) => resolve(error ? '' : output.replace(/\n$/, '')))
  })
  const root = await read('rev-parse', '--show-toplevel')
  if (!root || !isAbsolute(root) || /[\r\n]/.test(root)) return { cwd }
  const branch = await read('symbolic-ref', '--short', '-q', 'HEAD') || await read('rev-parse', '--short', 'HEAD')
  return { cwd, root, branch }
}

function registerIpc(): void {
  // 每次列表都重探 PATH：渲染层在 ＋ 菜单/命令面板打开时拉取，
  // 运行中安装的 shell 无需重启立即可选（补齐/翻灰都由 registry.refresh 做）
  const profiles = () => {
    const available = findOnPath('ssh')
    const ssh = settingsStore.get().connections.map((c) => sshProfile(c, available))
    return [...registry.list().filter((p) => !ssh.some((c) => c.id === p.id)), ...ssh]
  }
  ipcMain.handle('profiles:list', () => {
    registry.refresh()
    return profiles()
  })
  let firstDocument = true
  ipcMain.handle('app:startup', async (): Promise<StartupState> => {
    // The initial scan ran in this same launch. A renderer reload still needs
    // to see changed files, just like opening Settings or the profile menu.
    if (!firstDocument) {
      registry.refresh()
      themes.refresh()
      plugins.refresh()
    }
    const fresh = firstDocument && freshBackend
    firstDocument = false
    const state: StartupState = {
      language: language(), settings: settingsStore.get(),
      profiles: profiles(), themes: themes.list(), plugins: plugins.list()
    }
    // Preload runs while Chromium is still parsing the UI. Only overlap an
    // ordinary local shell with that work. Explicit profiles, external requests,
    // restored sessions and slow tmux servers use the normal handshake.
    if (fresh && !pendingOpenDirs.length && !state.settings.defaultProfileId &&
        !backend.disconnected && !finishing) {
      const first = state.profiles.find(p => p.available !== false &&
        !state.settings.connections.some(c => c.id === p.id))
      if (first && first.command === first.id && ['bash', 'zsh', 'fish', 'sh'].includes(first.id) &&
          !first.args?.length && !first.cwd && !first.env) {
        // Never hold up the UI waiting for a slow server. A late start will
        // be handled by session:restore, including any queued CLI requests.
        const timeout = new Promise<false>(resolve => { setTimeout(() => resolve(false), 35) })
        const ready = await Promise.race([fresh, timeout])
        if (!ready || pendingOpenDirs.length || backend.disconnected || restoringView || finishing || quitPrompting) return state
        output.beginStartup(() => backend.pauseStartupOutput())
        try {
          state.firstTab = await createTerm(first.id)
        } catch (error) {
          output.finishStartup(false)
          state.firstTabError = error instanceof Error ? error.message : String(error)
        }
      }
    }
    return state
  })

  ipcMain.handle('settings:language', () => language())
  ipcMain.handle('settings:get', () => settingsStore.get())
  ipcMain.handle('settings:set', (_e, patch: unknown) => {
    const prev = settingsStore.get()
    const next = settingsStore.set(patch)
    if (next.language !== prev.language) {
      applyLanguage()
      mainWindow?.webContents.send('language:changed', language())
    }
    // 主题变化同步到 nativeTheme：渲染层 prefers-color-scheme（matchMedia）随之联动
    if (next.theme !== prev.theme) nativeTheme.themeSource = next.theme
    // 回滚行数变化下发 tmux 全局 history-limit：此后新建的 pane 生效（既有 pane
    // 容量冻结在创建时刻，tmux 语义，见 TmuxBackend.applyScrollback 注释）；
    // 异步失败仅日志——xterm 侧与回放行数仍按新值走，不阻塞设置提交
    if (next.scrollbackLines !== prev.scrollbackLines) {
      backend.applyScrollback().catch((e) => console.error('[tmux] apply scrollback failed:', e))
    }
    return next
  })
  ipcMain.handle('settings:fonts', () => listMonospaceFonts())

  // 配色方案列表：每次调用重扫 themes 目录（设置页/面板打开时拉取，
  // 运行中新增的主题文件无需重启即可选）
  ipcMain.handle('themes:list', () => {
    themes.refresh()
    return themes.list()
  })

  // 声明式插件列表：每次调用重扫 plugins 目录（面板/菜单/设置页打开时拉取），
  // 附带 Tier 2 权限决策状态（entry 插件声明了 connect 才有）
  const insightJobs=new Set<string>()
  ipcMain.handle('plugins:insight',async(_e,id:unknown,request:unknown,pane:unknown,kind:unknown)=>{
    if(typeof id!=='string'||typeof request!=='string'||typeof pane!=='string'||(kind!=='git'&&kind!=='system'))throw Error('invalid')
    const allowed=()=>{
      const p=plugins.list().find(x=>x.id===id&&x.requestId===request)
      return p&&!p.disabled&&p.permDecision?.decided&&!p.permDecision.denied&&
        !p.permDecision.omit?.includes(kind)&&p.permissions?.terminal?.includes(kind)
    }
    if(!allowed()||insightJobs.has(id)||insightJobs.size>=6)throw Error('unavailable')
    insightJobs.add(id)
    try{
      const cwd=kind==='git'?await backend.paneCwdOf(pane):undefined
      const result=kind==='system'?await readSystem():cwd?await readGit(cwd,id==='git-workbench'&&plugins.isBuiltin(id)):undefined
      if(!allowed()||!result)throw Error('unavailable')
      return result
    }finally{insightJobs.delete(id)}
  })
  ipcMain.handle('plugins:issues',()=>plugins.diagnostics())
  const examples=new Map([['focus-timer',examplePlugin],['text-stats',textSample],['test-explorer',testExplorer],['project-tasks',projectTasks],['diff-viewer',compareFiles]])
  const readSamples = () => catalog.flatMap(({id,license,sha256})=>{
    const raw=examples.get(id)
    if(!raw)return []
    const pkg=parsePackage(raw)
    return pkg.id===id&&pkg.digest===sha256?[{...packageSummary(pkg),license,digest:sha256}]:[]
  })
  let catalogCache: ReturnType<typeof readSamples> | undefined
  const samples = () => catalogCache ??= readSamples()
  const market=new PluginMarket()
  const checkMarket=(e: Electron.IpcMainInvokeEvent)=>{
    if(process.argv.includes('--safe-plugins')||e.sender!==mainWindow?.webContents||e.senderFrame!==e.sender.mainFrame)throw Error('safe')
  }
  ipcMain.handle('plugins:market',async(e,source:string)=>{
    checkMarket(e)
    try{return await market.load(source)}catch{throw Error('market-index')}
  })
  ipcMain.handle('plugins:download',async(e,id:string,digest:string)=>{
    checkMarket(e)
    const raw=await market.download(id,digest).catch(()=>{throw Error('market-package')})
    plugins.refresh()
    return plugins.packages.preview(raw)
  })
  ipcMain.handle('plugins:catalog',()=>({samples:samples(),safe:process.argv.includes('--safe-plugins')}))
  ipcMain.handle('plugins:preview',async(_event,example:unknown)=>{
    if(process.argv.includes('--safe-plugins'))throw Error('safe')
    if(example){
      const id=example===true?'focus-timer':example
      if(typeof id!=='string'||!samples().some(x=>x.id===id))throw Error('unknown')
      return plugins.packages.preview(examples.get(id)!)
    }
    const pick=await dialog.showOpenDialog({properties:['openFile'],filters:[{name:'Felmux',extensions:['tmplugin']}]})
    if(pick.canceled||!pick.filePaths[0])return null
    const path=pick.filePaths[0]
    const st=await stat(path)
    if(!st.isFile()||st.size>2_097_152)throw Error('size')
    return plugins.packages.preview(await readFile(path,'utf8'))
  })
  ipcMain.handle('plugins:previous', (_e,id:unknown,digest:unknown)=>{
    if(typeof id!=='string'||typeof digest!=='string') throw Error('stale')
    plugins.refresh()
    return plugins.packages.reviewPrevious(id,digest)
  })
  ipcMain.handle('plugins:install',(_e,digest:unknown)=>{
    if(typeof digest!=='string')throw Error('digest')
    plugins.refresh()
    plugins.packages.install(digest)
    plugins.refresh()
  })
  ipcMain.handle('plugins:remove',(_e,id:unknown,digest:unknown)=>{
    if(typeof id!=='string'||typeof digest!=='string')throw Error('digest')
    plugins.refresh()
    if(!plugins.list().some(p=>p.id===id&&p.packageDigest===digest))throw Error('stale')
    pluginPerms.clear(id)
    plugins.packages.remove(id,digest)
    plugins.refresh()
  })

  ipcMain.handle('plugins:list', () => {
    plugins.refresh()
    return plugins.list()
  })

  ipcMain.handle('plugins:revoke', (_e, id: unknown, requestId: unknown) => {
    if (typeof id !== 'string' || typeof requestId !== 'string' || !plugins.revoke(id, requestId))
      throw Error('stale')
  })

  ipcMain.handle('plugins:grant-perm', (_e, id: unknown, requestId: unknown, allow: unknown,choice:unknown) => {
    if (typeof id !== 'string' || typeof requestId !== 'string' || typeof allow !== 'boolean') return false
    return plugins.decide(id, requestId, allow,choice)
  })

  // 插件 fs 通道（Tier 2 fs 权限）：渲染层只透传「插件 id + 操作名 + 参数」，
  // 权限 gate 与路径/大小防御全部在 pluginFs（主进程侧收口，见其文件头）。
  // 返回 {ok,value}|{ok,error}，永不 reject——帧桥把 error 串原样带给插件
  ipcMain.handle('plugins:fs-call', (_e, pluginId: unknown, op: unknown, args: unknown) =>
    pluginFsCall(fsDeps, pluginId, op, args)
  )

  // 标签活动 pane 的当前工作目录（插件 terminals.cwd 的数据源）：tmux
  // display-message 查询，pane 不存在/后端未就绪返回 undefined
  ipcMain.handle('term:cwd', async (_e, id: unknown) => {
    if (typeof id !== 'string') return undefined
    return (await backend.paneCwdOf(id)) ?? undefined
  })

  ipcMain.handle('term:resolve-file-link', (_e, id: unknown, raw: unknown) => {
    if (typeof id !== 'string') return
    return resolveFileLink(raw, async () => (await backend.paneCwdOf(id)) ?? undefined)
  })

  // 管理 UI：禁用开关（plugin-state.json 持久化，禁用即贡献清空+代码帧拆除）
  ipcMain.handle('plugins:set-enabled', (_e, id: unknown, enabled: unknown) => {
    if (typeof id !== 'string' || typeof enabled !== 'boolean') return
    // 只对已扫描到的插件生效（不存在的 id 静默忽略，不落垃圾条目）
    if (!plugins.getDir(id)) return
    if (!enabled) forgetFolder(plugins.fileGrant(id))
    pluginState.setDisabled(id, !enabled)
  })

  // 管理 UI：清除权限决策（「重新询问」），下次扫描重新弹批准框
  ipcMain.handle('plugins:reset-perm', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    pluginPerms.clear(id)
  })

  // 管理 UI：在文件管理器里打开插件根目录（本地动作，零网络）
  ipcMain.handle('plugins:open-dir', async () => {
    const path = plugins.rootDir()
    const error = await shell.openPath(path)
    return { path, error: error || undefined }
  })

  // 管理 UI：插件根目录路径（纯查询，无副作用——设置页只展示不打开）
  ipcMain.handle('plugins:dir-path', () => plugins.rootDir())

  ipcMain.on('term:parsed', (_e, id, token) => output.parsed(id, token))
  ipcMain.on('term:visible', (_e, ids) => {
    if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) output.setVisible(ids)
  })
  ipcMain.handle('system:low-memory', async () =>
    readFile('/proc/meminfo', 'utf8').then(memoryIsLow, () => false))
  ipcMain.handle('pane:index', (_e, compact) => backend.paneIndex(compact === true))
  ipcMain.handle('pane:can-insert', (_e, id) => typeof id === 'string' && backend.canInsert(id))
  ipcMain.handle('pane:project', (_e, id, git) => projectInfo(id, git === true))
  ipcMain.handle('pane:transfer', (_e, from, to) => backend.transferPane(from, to))
  ipcMain.handle('pane:swap', (_e, from, to) => backend.swapPanes(from, to))
  ipcMain.handle('pane:arrange', (_e, id, layout) => backend.arrangePanes(id, layout))
  ipcMain.on('pane:snooze', (_e, id) => { output.flush(); backend.snooze(id) })
  ipcMain.handle('pane:resources', () => backend.resources())
  ipcMain.handle('pane:protect', (_e, id, value) => backend.protectPane(id, value))
  ipcMain.handle('text:save', async (_e, kind, text) => {
    const keys = kind === 'keys'
    if ((!keys && kind !== 'log') || typeof text !== 'string' || Buffer.byteLength(text) > (keys ? 65536 : 16 << 20))
      throw Error(tr('导出内容超过大小限制'))
    const result = await dialog.showSaveDialog({
      title: keys ? tr('导出快捷键方案') : tr('导出当前缓冲区 · 请留意敏感信息'),
      defaultPath: keys ? 'shortcuts.json' : 'terminal.log',
      filters: [{ name: keys ? tr('快捷键') : tr('纯文本'), extensions: keys ? ['json'] : ['log', 'txt'] }]
    })
    if (result.canceled || !result.filePath) return false
    await writeFile(result.filePath, text, { mode: 0o600 })
    return true
  })
  ipcMain.handle('workspace:export', async (_e, json: string) => {
    if (typeof json !== 'string' || Buffer.byteLength(json) > 2 * 1024 * 1024) throw Error(tr('工作区超过 2 MiB'))
    const { filePath, canceled } = await dialog.showSaveDialog({
      defaultPath: 'workspace.json', filters: [{ name: tr('工作区'), extensions: ['json'] }]
    })
    if (canceled || !filePath) return false
    if (extname(filePath).toLowerCase() !== '.json') throw Error(tr('请选择 JSON 文件'))
    await writeFile(filePath, json, { mode: 0o600 })
    return true
  })
  ipcMain.handle('workspace:check', async (_e, profiles: string[], directories: string[], localOnly: boolean) => {
    if (!Array.isArray(profiles) || profiles.length > 100 || profiles.some((id) => typeof id !== 'string') ||
        !Array.isArray(directories) || directories.length > 6400) throw Error(tr('工作区模板无效'))
    registry.refresh()
    const unavailable = profiles.filter((id) => {
      const profile = resolveProfile(id)
      return !profile || profile.available === false || (localOnly &&
        (!['bash', 'zsh', 'fish', 'pwsh'].includes(id) || profile.command?.split('/').at(-1) !== id || !!profile.args?.length))
    })
    const paths = await Promise.all(directories.map((dir) => requiredDir(dir).catch(() => null)))
    return { unavailable, paths }
  })
  ipcMain.handle('background:rows', (_e, id) => typeof id === 'string' ? backend.backgroundRows(id) : [])
  ipcMain.handle('pane:layout', (_e, id, layout) => backend.restoreLayout(id, layout))
  ipcMain.on('app:size', (_e, w, h) => {
    if (!mainWindow || !Number.isInteger(w) || !Number.isInteger(h)) return
    const { width, height } = screen.getDisplayMatching(mainWindow.getBounds()).workArea
    mainWindow.setSize(Math.min(width, Math.max(w, 720)), Math.min(height, Math.max(h, 480)))
  })
  let lastNotification = 0
  const notifyTask = (code: number, seconds: number) => {
    if (!settingsStore.get().taskNotifications || !Notification.isSupported() ||
        !Number.isInteger(code) || !Number.isInteger(seconds) || seconds < 10 ||
        Date.now() - lastNotification < 3000) return
    lastNotification = Date.now()
    new Notification({ title: code === 0 ? tr('终端任务完成') : tr('终端任务失败'),
      body: tr('耗时 {0} 秒，退出码 {1}', seconds, code) }).show()
  }
  hub.on('background:complete', notifyTask)
  ipcMain.on('task:complete', (_e, code: number, seconds: number) => notifyTask(code, seconds))
  ipcMain.handle('app:diagnostics', async () => {
    const tmux = await new Promise<string>((resolve) =>
      void execFile('tmux', ['-V'], { timeout: 1500 }, (err, version) =>
        resolve(err ? 'unavailable' : version.trim())))
    const panes = await backend.paneIndex().catch(() => [])
    return JSON.stringify({
      version: __APP_VERSION__, build: __BUILD_INFO__, tmux, platform: process.platform,
      arch: process.arch, electron: process.versions.electron, chrome: process.versions.chrome,
      session: process.env.XDG_SESSION_TYPE ?? 'unknown',
      scaleFactors: screen.getAllDisplays().map((d) => d.scaleFactor),
      gpuRequested: settingsStore.get().gpuRendering, gpuOnDemand: settingsStore.get().gpuOnDemand,
      scrollback: settingsStore.get().scrollbackLines,
      transport: backend.transport, nativeBytes: backend.nativeBytes,
      scrollbackBudget: settingsStore.get().scrollbackBudget, dataChunks: output.received, dataMessages: output.sent,
      panes: panes.length, parkedPanes: panes.filter((p) => p.parked).length
    }, null, 2)
  })

  const createTerm = async (profileId: string, cwd?: unknown) => {
    // 插件注入的 profile 同走此口：渲染层永远只传 id 引用（「插件:局部」），
    // 命令体一律由主进程侧注册表解析——不给渲染层开「任意命令直传」的面
    const profile = resolveProfile(profileId)
    if (!profile) throw new Error(`profile not found: ${profileId}`)
    const info = await backend.create(profile, cwd === undefined ? undefined : await requiredDir(cwd))
    persistSession() // 新窗口立即可恢复（不等渲染层 debounce 上报）
    return info
  }
  ipcMain.handle('term:create', (_e, profileId: string, cwd?: unknown) => createTerm(profileId, cwd))

  // AI Agent 列表：每次调用重探（$PATH + 常见全局 bin 目录），右键菜单/设置页
  // 打开时拉取——运行中新装的 agent 无需重启即入菜单
  ipcMain.handle('agents:list', () => listAgents(settingsStore.get()))

  // 新标签启动 agent：cwd 取 opts.dir（外部指定）或 opts.fromTermId 所在 pane
  // 的实际工作目录（右键菜单）。渲染层只传 agent id，命令体由主进程注册表
  // （内置 agents.json / 设置页自定义条目）解析——与 term:create 同一安全约定。
  // 解析失败回退默认 shell 标签 + 系统通知
  ipcMain.handle('agent:launch', async (_e, agentId: unknown, opts?: unknown) => {
    if (typeof agentId !== 'string' || !agentId) throw new Error('agent:launch: bad agent id')
    const o = (typeof opts === 'object' && opts !== null ? opts : {}) as {
      dir?: unknown
      fromTermId?: unknown
    }
    let cwd: string | undefined
    if (typeof o.dir === 'string') cwd = existingDir(o.dir) ?? undefined
    if (!cwd && typeof o.fromTermId === 'string') {
      cwd = (await backend.paneCwdOf(o.fromTermId)) ?? undefined
    }
    const profile = agentProfile(agentId)
    if (!profile) {
      const info = await backend.create(defaultProfileForFallback(), cwd)
      persistSession()
      notifyAgentFallback(agentName(agentId, settingsStore.get()))
      return info
    }
    const info = await backend.create(profile, cwd)
    info.title = profile.name
    persistSession()
    return info
  })

  // 会话恢复：附着成功时返回前台标签与分组/活跃/改名态（一次性，取后即清）。
  // 后台标签不在这里面。promptRestore：上次「移到后台」退出后，这次要先问。
  // 先等后端就绪再读结果（见 backendStarted 注释）
  ipcMain.on('session:retry', () => backend.retryConnection())
  ipcMain.handle('session:restore', async (event, defaultProfile: unknown): Promise<SessionStart> => {
    // The renderer has subscribed to output. Keep external requests queued
    // through attachment so they cannot race the saved foreground tabs.
    restoringView = false
    output.finishStartup()
    // 首次附着失败可能早于渲染进程的事件订阅。
    if (backend.disconnected) event.sender.send('term:connection', backend.connectionState)
    if (backendStarted) await backendStarted.catch(() => undefined)
    if (restoredTabs?.length) await backend.refreshLayouts()
    const tabs = restoredTabs ?? []
    restoredTabs = null
    const saved = sessionStore.get()
    const promptRestore = !!saved?.promptRestore && backend.backgroundCount() > 0
    const interrupted = interruptedTabs.length > 0
    rendererReady = true
    const dirs = pendingOpenDirs.splice(0)
    if (tabs.length === 0 && !promptRestore && !interrupted) {
      // Start the default shell while React paints the window, in the same
      // round trip. Profile lookup and session persistence match Ctrl+Shift+T.
      if (!dirs.length && !backend.disconnected && typeof defaultProfile === 'string' && defaultProfile) {
        return { dirs, created: await createTerm(defaultProfile) }
      }
      return { dirs }
    }
    const ids = new Set(tabs.map((t) => t.id))
    const missing = interruptedTabs.filter((t) => !ids.has(t.id)).map((t) => t.title)
    interruptedTabs = []
    const restored = {
      interrupted, missing, tabs,
      groups: (saved?.groups ?? []).filter((g) => tabs.some((t) => t.groupId === g.id)),
      activeId: saved && ids.has(saved.activeId) ? saved.activeId : (tabs[0]?.id ?? ''),
      renamed: (saved?.tabs ?? []).filter((t) => t.renamed && ids.has(t.id)).map((t) => t.id),
      promptRestore
    }
    return { dirs, restored }
  })

  ipcMain.handle('session:pane-busy', (_e, id: unknown) =>
    typeof id === 'string' ? backend.paneBusy(id) : true
  )
  ipcMain.handle('session:tab-busy', (_e, id: unknown) =>
    typeof id === 'string' ? backend.tabBusy(id) : false
  )

  // 先保存，再移走前台界面。IPC 在同一轮同步处理，失败时不改变窗格和焦点。
  ipcMain.handle('session:park', (_e, id: unknown) => {
    if (typeof id !== 'string' || !backend.tabInfo(id) || finishing) return false
    if (!persistSession({ parking: id })) {
      dialog.showErrorBox(tr('无法移到后台'), tr('无法保存会话，请检查配置目录的写入权限和磁盘空间。'))
      return false
    }
    output.flush()
    return backend.park(id, parkPatch(id))
  })

  ipcMain.handle('session:background', (_e, resources) => backend.listBackground(resources === true))

  ipcMain.handle('session:unpark', async (_e, id: unknown) => {
    if (typeof id !== 'string') return null
    const item = await backend.unpark(id)
    if (item) persistSession()
    return item
  })

  ipcMain.handle('session:unpark-all', async () => {
    const items = await backend.unparkAll()
    persistSession({ promptRestore: false })
    return items
  })

  ipcMain.handle('session:kill-background', (_e, id: unknown) => {
    if (typeof id !== 'string') return
    backend.killParked(id)
    persistSession()
  })

  // 启动询问答完：无论是否恢复，都不再在后续启动里重复问
  ipcMain.handle('session:dismiss-prompt', () => {
    persistSession({ promptRestore: false })
  })

  // 关程序对话框的选择。idle 不退出，返回被关掉的空闲标签 id 给渲染层摘掉
  ipcMain.handle('session:quit-choice', async (_e, choice: unknown) => {
    if (choice === 'cancel') {
      quitPrompting = false
      return []
    }
    if (choice === 'idle') {
      const { idle } = await backend.classifyForeground()
      for (const id of idle) backend.kill(id, { silent: true })
      persistSession()
      quitPrompting = false
      return idle
    }
    if (choice !== 'all' && choice !== 'park') return []
    await quitForeground(choice === 'park')
    return []
  })

  // 恢复标签的屏幕回放：TermView 挂载后按需拉取（主进程 capture-pane 快照+光标定位）
  ipcMain.handle('session:replay', (_e, id: unknown) =>
    typeof id === 'string' ? backend.takeReplay(id) : ''
  )

  // 渲染层 UI 态上报（debounce 合并）：与后端窗口映射对账后落盘
  ipcMain.on('session:sync', (_e, payload: unknown) => {
    if (isolatedRun && !testRun?.multi) return
    const p = payload as SessionUiSync | null
    if (
      !p ||
      !Array.isArray(p.tabs) ||
      !Array.isArray(p.groups) ||
      p.tabs.some((t) => !t || typeof t.id !== 'string' || typeof t.title !== 'string') ||
      p.groups.some((g) => !g || typeof g.id !== 'string') ||
      typeof p.activeId !== 'string'
    ) {
      return
    }
    lastSync = p
    persistSession()
  })

  // Ctrl+Shift+Q：只结束前台并退出。已经在后台的终端不杀，用户从列表里自己关
  ipcMain.on('session:quit-all', () => {
    console.log('[session] quit-foreground requested')
    void considerQuit(true)
  })

  ipcMain.on('term:input', (_e, id: string, data: string | Uint8Array) => {
    if (typeof data !== 'string' && !(data instanceof Uint8Array)) return
    if (__E2E__) inputEventsAtMain++
    backend.write(id, data)
  })

  // 终端复制/粘贴的剪贴板通道：渲染层 navigator.clipboard 在 X11 下不可靠，统一走主进程
  ipcMain.on('clipboard:write', (_e, text: unknown) => {
    if (typeof text === 'string') clipboard.writeText(text)
  })
  ipcMain.handle('clipboard:read', (_e, source: unknown) =>
    (source === 'selection' && clipboard.selection ? clipboard.selection : clipboard).readText()
  )

  // 终端里点击链接（URL 检测 / OSC 8 超链接）交给系统浏览器：与 window.open
  // 同一个 http/https 白名单出口（openExternalHttp），渲染层 CSP 不放行任何
  // 网络连接，链接打开是唯一经主进程的外跳路径
  ipcMain.on('shell:openExternal', (_e, url: unknown) => {
    if (typeof url === 'string') openExternalHttp(url)
  })

  ipcMain.on('term:resize', (_e, id: string, cols: number, rows: number) =>
    backend.resize(id, cols, rows)
  )
  ipcMain.on('term:kill', (_e, id: string) => {
    output.flush()
    backend.kill(id)
    persistSession() // 窗口集合变化即时落盘，崩溃后恢复面最小
  })

  // 分屏：在 fromId pane 的右侧（h）/下方（v）分出新 pane。profile 沿 tab 的
  // 记录由主进程侧注册表解析（渲染层只传 id 引用，命令面与 term:create 一致）
  ipcMain.on('pane:name', (_e, id, name) => backend.namePane(id, name))
  ipcMain.handle('pane:split', async (_e, tabId: string, fromId: string, dir: string, cwd?: unknown, profileId?: string) => {
    const info = backend.tabInfo(tabId)
    if (!info) throw new Error(`tab not found: ${tabId}`)
    const profile = resolveProfile(profileId ?? backend.paneProfile(fromId) ?? info.profileId)
    if (!profile) throw new Error(`profile not found: ${info.profileId}`)
    return backend
      .splitPane(tabId, fromId, dir === 'h' ? 'h' : 'v', profile, cwd === undefined ? undefined : await requiredDir(cwd))
      .then((id) => {
        persistSession() // 与 term:create 同节拍（pane 挂在既有 window 上，对账幂等）
        return id
      })
  })
  // 把手拖拽落点（pane 级尺寸）与 tmux 侧 active 同步（点击/键盘导航后）
  ipcMain.on('pane:resize', (_e, id: string, cols: number, rows: number) =>
    backend.resizePane(id, cols, rows)
  )
  ipcMain.on('pane:select', (_e, id: string) => backend.selectPane(id))
  // 窗格放大/还原（resize-pane -Z 的 toggle）：zoom 态在 tmux 侧，无需动会话存档
  ipcMain.on('pane:zoom', (_e, id: string) => backend.zoomPane(id))
  ipcMain.on('pane:kill', (_e, id: string) => {
    backend.killPane(id)
    persistSession() // 唯一 pane 时降级为关标签（window 集合变化）
  })
}

/** 外部目录参数：--open-dir=<path> / --open-dir <path>（Nautilus 扩展用两段式，
    参数列表零拼接），否则第一个非选项位置参数（dev 下 argv[1] 是脚本路径） */
function extractOpenDir(argv: string[]): string | undefined {
  const flag = argv.find((a) => a.startsWith('--open-dir='))
  if (flag) {
    const p = flag.slice('--open-dir='.length)
    if (p) return p
  }
  const i = argv.indexOf('--open-dir')
  if (i >= 0 && i + 1 < argv.length && argv[i + 1] && !argv[i + 1].startsWith('-')) {
    return argv[i + 1]
  }
  for (const a of argv.slice(app.isPackaged ? 1 : 2)) {
    if (!a.startsWith('-')) return a
  }
  return undefined
}

/** --agent=<id> / --agent <id>：与 --open-dir 配对（Nautilus 子菜单 / CLI 指名
    在目录启动 agent）。id 字符集与 settings 的 AGENT_ID_RE 同口径，非法值按
    未提供处理 */
function extractAgentArg(argv: string[]): string | undefined {
  const eq = argv.find((a) => a.startsWith('--agent='))
  let v = eq ? eq.slice('--agent='.length) : undefined
  if (!v) {
    const i = argv.indexOf('--agent')
    if (i >= 0 && i + 1 < argv.length) v = argv[i + 1]
  }
  return v && /^[a-z0-9][a-z0-9-]*$/.test(v) ? v : undefined
}

const testRun = __E2E__ ? prepareTests({
  backend, hub, registry, plugins, settingsStore, sessionStore, pluginState, fsDeps,
  inputCount: () => inputEventsAtMain, cliOpenDir: extractOpenDir(process.argv),
  persistSession, parkPatch, finishForegroundQuit
}) : null
function applyLanguage(): void {
  const preference = settingsStore.get().language
  setLanguage(preference === 'system'
    ? testRun?.systemLanguage ?? systemLanguage(process.env, app.getLocale())
    : preference)
}

const isolatedRun = !!testRun
const cliOpenDir = testRun?.openDir ?? extractOpenDir(process.argv)
const cliAgentId = testRun?.agent ?? extractAgentArg(process.argv)

if (!isolatedRun && !app.requestSingleInstanceLock({ openDir: cliOpenDir ?? null, agentId: cliAgentId ?? null })) {
  // 第二实例：目录与 agent 已通过 additionalData 带给首实例，自己直接退出
  app.quit()
} else {
  if (!isolatedRun) {
    app.on('second-instance', (_e, argv, _wd, additionalData) => {
      const data = additionalData as { openDir?: string | null; agentId?: string | null } | undefined
      enqueueOpenDir(data?.openDir ?? extractOpenDir(argv), data?.agentId ?? extractAgentArg(argv))
      focusMainWindow()
    })
  }

  app.whenReady().then(async () => {
    settingsStore.load()
    applyLanguage()
    // 启动即按存档主题定向：dark/light 覆盖，system 交给系统偏好；
    // 必须在 createWindow 之前，窗口装饰（darkTheme）取的是此刻的有效值
    nativeTheme.themeSource = settingsStore.get().theme
    try {
      // Let Chromium start the document while we synchronously prepare the
      // initial snapshot. No IPC can be delivered before this turn completes.
      registerTmplugProtocol(plugins)
      if (!testRun?.smoke) createWindow()
      registry.load()
      sessionStore.load()
      themes.load()
      pluginPerms.load()
      pluginState.load()
      registerIpc()
      const attach = !isolatedRun || testRun?.attach ? sessionStore.attachCandidate() ?? undefined : undefined
      interruptedTabs = attach?.tabs ?? []
      plugins.load()
      if (testRun?.smoke) {
        await backend.start()
        await testRun.smoke()
        return
      }

      enqueueOpenDir(cliOpenDir, cliAgentId)
      const started = backend.start(attach)
      backendStarted = started
      if (!attach) freshBackend = started.then(tabs => !tabs.length, () => false)
      // GUI 路径不 await start：这里挂一个兜底 catch 防止 tmux 缺失时
      // unhandledRejection 刷屏；e2e 路径 await started 仍能拿到失败
      started
        .then((restored) => {
          if (restored.length > 0) restoredTabs = restored
        })
        .catch((e) => console.error('[tmux] backend start failed:', e))

      if (mainWindow) testRun?.onWindow(mainWindow, started)
    } catch (e) {
      console.error('BOOT_FAIL:', e)
      await backend.dispose().catch(() => undefined)
      app.exit(1)
    }
  })
}

process.on('unhandledRejection', (e) => console.error('UNHANDLED_REJECTION:', e))

// 退出语义：关窗对话框（或没有正在跑的前台终端时的直接路径）已经 dispose。
// 这里只负责把进程退出。隔离测试不弹窗，窗口关掉就终结整个 tmux（含后台），
// 避免测试残留服务器。真实使用里后台终端只在用户从列表点「结束」时才杀
app.on('window-all-closed', () => {
  output.finishStartup(false)
  if (isolatedRun) {
    void backend.dispose().then(() => app.quit())
    return
  }
  if (closeFinished) {
    app.quit()
    return
  }
  void considerQuit()
})
