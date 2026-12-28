import { tr, setLanguage, systemLanguage } from '../shared/i18n'
import { app, Menu, dialog, nativeTheme, protocol } from 'electron'
import { OutputQueue } from './terminal/outputQueue'
import { EventEmitter } from 'events'
import { prepareTests, filesProbe } from '../../tests/e2e/testRunner'
import { sshProfile } from '../shared/ssh'
import { findOnPath, ProfileRegistry, type Profile } from './settings/profiles'
import { SafeStart } from './settings/recovery'
import { SettingsStore } from './settings/settings'
import { resolveAgent } from './settings/agents'
import { SessionStore } from './session/session'
import { ThemeRegistry } from './settings/themes'
import { PluginRegistry } from './plugins/plugins'
import { PluginPermStore } from './plugins/pluginPerms'
import { PluginStateStore } from './plugins/pluginState'
import { type PluginFsDeps } from './plugins/pluginFs'
import { registerTmplugProtocol } from './plugins/pluginProtocol'
import { TmuxBackend } from './terminal/tmux'
import type { OpenDirRequest } from '../shared/types'
import { existingDir, requiredDir, extractOpenDir, extractAgentArg } from './app/directories'
import { createSessionLifecycle, Lifecycle } from './app/lifecycle'
import { focusMainWindow, createWindow } from './app/window'
import { registerPluginsIpc } from './ipc/pluginsIpc'
import { registerSettingsIpc } from './ipc/settingsIpc'
import { registerWorkspaceIpc } from './ipc/workspaceIpc'
import { registerSystemIpc } from './ipc/systemIpc'
import { registerPanesIpc } from './ipc/panesIpc'
import { registerTerminalIpc } from './ipc/terminalIpc'
import { registerAgentsIpc } from './ipc/agentsIpc'
import { registerSessionIpc } from './ipc/sessionIpc'
import { registerStartupIpc } from './ipc/startupIpc'

// No application menu on Linux. Avoid building Electron's default menus
// before creating the window and intercepting Alt shortcuts used by shells.
Menu.setApplicationMenu(null)
// Bound the renderer's young-generation allocation during tab bursts. Leave
// custom V8 flags intact and do not cap scrollback or the long-lived heap.
if (!app.commandLine.hasSwitch('js-flags')) {
  app.commandLine.appendSwitch('js-flags', '--max-semi-space-size=8')
}
const life = new Lifecycle()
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
    if (!life.mainWindow || life.mainWindow.isDestroyed() || !life.mainWindow.isFocused()) return
    const choice = await dialog.showOpenDialog(life.mainWindow, {
      title: tr('为插件「{0}」选择只读目录', id),
      properties: ['openDirectory']
    })
    return choice.canceled ? undefined : choice.filePaths[0]
  },
  selectTextFile: async (id) => {
    if (!life.mainWindow || life.mainWindow.isDestroyed() || !life.mainWindow.isFocused()) return
    const choice = await dialog.showOpenDialog(life.mainWindow, {
      title: tr('为插件「{0}」选择一个文本文件', id),
      properties: ['openFile']
    })
    return choice.canceled ? undefined : choice.filePaths[0]
  }
}
// hub：主进程内分发终端事件（基准测试监听），同时转发给渲染进程
const hub = new EventEmitter()
hub.setMaxListeners(200)
const output = new OutputQueue((channel, ...args) => {
  if (!life.mainWindow || life.mainWindow.isDestroyed() || life.restoringView) return
  const contents = life.mainWindow.webContents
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
  if (!life.closeFinished) persistSession()
})
hub.on('session:reconciled', () => persistSession())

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

function enqueueOpenDir(raw: string | undefined, agentId?: string): void {
  const dir = existingDir(raw)
  if (!dir) return
  const req: OpenDirRequest = agentId ? { dir, agentId } : { dir }
  if (life.rendererReady && life.mainWindow && !life.mainWindow.isDestroyed()) {
    life.mainWindow.webContents.send('cli:open-dir', req)
  } else {
    life.pendingOpenDirs.push(req)
  }
}

let inputEventsAtMain = 0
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
  return (
    registry.get(id) ??
    plugins.getProfile(id) ??
    (id.startsWith('agent:') ? agentProfile(id.slice(6)) : undefined)
  )
}

function registerIpc() {
  const createTerm = async (profileId: string, cwd?: unknown) => {
    // 插件注入的 profile 同走此口：渲染层永远只传 id 引用（「插件:局部」），
    // 命令体一律由主进程侧注册表解析——不给渲染层开「任意命令直传」的面
    const profile = resolveProfile(profileId)
    if (!profile) throw new Error(`profile not found: ${profileId}`)
    const info = await backend.create(profile, cwd === undefined ? undefined : await requiredDir(cwd))
    persistSession() // 新窗口立即可恢复（不等渲染层 debounce 上报）
    return info
  }

  const trackInput = () => {
    inputEventsAtMain++
  }
  registerPluginsIpc({ life, plugins, backend, pluginPerms, pluginState, fsDeps })
  registerSettingsIpc({ settingsStore, life, backend, themes, applyLanguage })
  registerWorkspaceIpc({ registry, resolveProfile })
  registerSystemIpc({ life, plugins,settingsStore, hub, backend, output })
  registerPanesIpc({ backend, output, resolveProfile, persistSession })
  registerTerminalIpc({ backend, output, createTerm, persistSession, trackInput })
  registerAgentsIpc({ registry, settingsStore, backend, agentProfile, persistSession })
  registerSessionIpc({ life, backend, sessionStore, output, createTerm, actions, skipPersistence })
  registerStartupIpc({ life, settingsStore, registry, plugins, themes, backend, output, createTerm })
}

const skipPersistence = (): boolean => isolatedRun && !testRun?.multi
const actions = createSessionLifecycle(life, backend, sessionStore, settingsStore, skipPersistence)
const { persistSession, parkPatch, finishForegroundQuit, considerQuit } = actions
const testRun = __E2E__
  ? prepareTests({
      backend,
      hub,
      registry,
      plugins,
      settingsStore,
      sessionStore,
      pluginState,
      fsDeps,
      inputCount: () => inputEventsAtMain,
      cliOpenDir: extractOpenDir(process.argv),
      persistSession,
      parkPatch,
      finishForegroundQuit
    })
  : null
function applyLanguage(): void {
  const preference = settingsStore.get().language
  setLanguage(
    preference === 'system'
      ? (testRun?.systemLanguage ?? systemLanguage(process.env, app.getLocale()))
      : preference
  )
}

const isolatedRun = !!testRun
const cliOpenDir = testRun?.openDir ?? extractOpenDir(process.argv)
const cliAgentId = testRun?.agent ?? extractAgentArg(process.argv)

if (
  !isolatedRun &&
  !app.requestSingleInstanceLock({ openDir: cliOpenDir ?? null, agentId: cliAgentId ?? null })
) {
  // 第二实例：目录与 agent 已通过 additionalData 带给首实例，自己直接退出
  app.quit()
} else {
  if (!isolatedRun) {
    app.on('second-instance', (_e, argv, _wd, additionalData) => {
      const data = additionalData as { openDir?: string | null; agentId?: string | null } | undefined
      enqueueOpenDir(data?.openDir ?? extractOpenDir(argv), data?.agentId ?? extractAgentArg(argv))
      focusMainWindow(life)
    })
  }

  // 仅由获得单实例锁的主进程消费一次性标志，不退出或重建现有会话。
  const safeStart = new SafeStart(app.getPath('userData'))
  const safe = process.argv.includes('--safe-mode') || safeStart.queued
  settingsStore.gpuOff = safe || process.argv.includes('--disable-gpu')
  if (settingsStore.gpuOff) app.disableHardwareAcceleration()
  if (safe) {
    plugins.safeMode = true
    try { safeStart.set(false) } catch { console.warn('[settings] safe start still queued') }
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
      registerTmplugProtocol(plugins, __E2E__ ? filesProbe : undefined)
      if (!testRun?.smoke)
        createWindow(life, backend, sessionStore, output, actions, isolatedRun && !testRun?.testClose)
      registry.load()
      sessionStore.load()
      themes.load()
      pluginPerms.load()
      pluginState.load()
      registerIpc()
      const attach =
        !isolatedRun || testRun?.attach ? (sessionStore.attachCandidate() ?? undefined) : undefined
      life.interruptedTabs = attach?.tabs ?? []
      plugins.load()
      if (testRun?.smoke) {
        await backend.start()
        await testRun.smoke()
        return
      }

      enqueueOpenDir(cliOpenDir, cliAgentId)
      const started = backend.start(attach)
      life.backendStarted = started
      if (!attach)
        life.freshBackend = started.then(
          (tabs) => !tabs.length,
          () => false
        )
      // GUI 路径不 await start：这里挂一个兜底 catch 防止 tmux 缺失时
      // unhandledRejection 刷屏；e2e 路径 await started 仍能拿到失败
      started
        .then((restored) => {
          if (restored.length > 0) life.restoredTabs = restored
        })
        .catch((e) => console.error('[tmux] backend start failed:', e))

      if (life.mainWindow) testRun?.onWindow(life.mainWindow, started)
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
  if (life.closeFinished) {
    app.quit()
    return
  }
  void considerQuit()
})
