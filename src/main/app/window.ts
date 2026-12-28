import type { SessionStore } from '../session/session'
import { tr } from '../../shared/i18n'
import { app, BrowserWindow, dialog, nativeTheme, screen, shell } from 'electron'
import { execFile } from 'child_process'
import appIcon from '../../../build/icon.png?asset'
import { OutputQueue } from '../terminal/outputQueue'
import { join } from 'path'
import { TmuxBackend, type TermInfo } from '../terminal/tmux'
import type { Lifecycle, SessionActions } from './lifecycle'

export function focusMainWindow(life: Lifecycle): void {
  if (!life.mainWindow || life.mainWindow.isDestroyed()) return
  const win = life.mainWindow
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
      [
        '-id',
        String(xid),
        '-f',
        '_GTK_THEME_VARIANT',
        '8u',
        '-set',
        '_GTK_THEME_VARIANT',
        dark ? 'dark' : 'light'
      ],
      () => undefined
    )
  } catch {
    // 句柄不可用时放弃，装饰随下次启动
  }
}

// 外链统一出口：只放行网页协议交给系统浏览器；file:// 等其他 scheme 交给
// 外部处理器没有收益只有面（终端里的 URL 点击与 window.open 走同一白名单）
export function openExternalHttp(raw: string): void {
  try {
    const u = new URL(raw)
    if (u.protocol === 'http:' || u.protocol === 'https:') void shell.openExternal(u.href)
  } catch {
    // 非法 URL：静默拒绝
  }
}

export function createWindow(
  life: Lifecycle,
  backend: TmuxBackend,
  sessionStore: SessionStore,
  output: OutputQueue,
  { persistSession, considerQuit }: SessionActions,
  bypassClose: boolean
): void {
  const dark = nativeTheme.shouldUseDarkColors
  const wayland = process.env.WAYLAND_DISPLAY || process.env.XDG_SESSION_TYPE === 'wayland'
  // On small Wayland outputs, the minimum plus client-side decorations can
  // exceed a fullscreen configure. Weston then disconnects the client. Allow
  // space for the frame (44 DIP with Electron on Weston) on either axis.
  const areas = wayland ? screen.getAllDisplays().map((display) => display.workAreaSize) : []
  const minimum = (axis: 'width' | 'height', preferred: number) =>
    areas.reduce((limit, area) => (area[axis] > 64 ? Math.min(limit, area[axis] - 64) : limit), preferred)
  life.mainWindow = new BrowserWindow({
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
  life.mainWindow.removeMenu()
  const contents = life.mainWindow.webContents
  let failures: number[] = []
  contents.on('render-process-gone', (_e, details) => {
    if (life.closeFinished || life.finishing || details.reason === 'clean-exit' || contents.isDestroyed())
      return
    life.rendererReady = false
    life.restoringView = true
    output.reset()
    failures = failures.filter((at) => Date.now() - at < 60000)
    if (failures.length >= 3) {
      dialog.showErrorBox(
        tr('终端界面连续中断'),
        tr('已停止自动重载。原 tmux 任务仍可能存活，请检查本机资源后重新打开应用。')
      )
      return
    }
    failures.push(Date.now())
    persistSession()
    const live = backend.restartView()
    const byId = new Map(live.map((t) => [t.id, t]))
    const ordered: TermInfo[] = []
    for (const t of life.lastSync?.tabs ?? []) {
      const item = byId.get(t.id)
      if (item) ordered.push({ ...item, title: t.title, pinned: t.pinned, groupId: t.groupId })
      byId.delete(t.id)
    }
    life.restoredTabs = [...ordered, ...byId.values()]
    life.interruptedTabs = sessionStore.get()?.tabs ?? []
    if (!life.interruptedTabs.length)
      life.interruptedTabs = life.restoredTabs.map((t) => ({
        ...t,
        windowId: backend.windowIds().get(t.id)!
      }))
    setTimeout(() => {
      if (!contents.isDestroyed() && !life.finishing && !life.closeFinished) contents.reload()
    }, failures.length * 250)
  })
  contents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || input.meta || input.isComposing) return
    // Cross-origin panel keyboard events do not bubble into the host. Match
    // only native input against the active terminal profile's global shortcuts.
    if ((input.control || input.alt || input.shift) && contents.focusedFrame?.url.startsWith('tmplug://')) {
      const key = /^(Key[A-Z]|Digit[0-9])$/.test(input.code)
        ? input.code.slice(-1)
        : input.key.length === 1
          ? input.key.toUpperCase()
          : input.key
      const chord =
        (input.control ? 'Ctrl+' : '') + (input.alt ? 'Alt+' : '') + (input.shift ? 'Shift+' : '') + key
      if (life.panelKeys.has(chord)) {
        e.preventDefault()
        if (!input.isAutoRepeat) contents.send('plugins:panel-shortcut', chord)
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
  const win = life.mainWindow
  if (wayland) {
    contents.once('did-finish-load', () => {
      if (!win.isDestroyed()) win.show()
    })
  } else {
    win.once('ready-to-show', () => win.show())
  }
  life.mainWindow.on('closed', () => (life.mainWindow = null))
  // 关窗先问。隔离测试沿用「窗口关掉就 dispose」，不插对话框
  life.mainWindow.on('close', (e) => {
    if (life.closeFinished || bypassClose) return
    e.preventDefault()
    void considerQuit()
  })
  // 有效深浅变化（设置切换或系统深浅切换）时同步标题栏装饰
  nativeTheme.on('updated', () => {
    if (life.mainWindow && !life.mainWindow.isDestroyed()) {
      syncTitleBarVariant(life.mainWindow, nativeTheme.shouldUseDarkColors)
    }
  })
  life.mainWindow.webContents.on('console-message', (_e, _level, message) => {
    if (__E2E__ && process.env.E2E_DEBUG) console.log('[renderer]', message)
  })
  life.mainWindow.webContents.setWindowOpenHandler((details) => {
    openExternalHttp(details.url)
    return { action: 'deny' }
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    life.mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    life.mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }
}
