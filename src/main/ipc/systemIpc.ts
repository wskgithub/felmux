import { tr } from '../../shared/i18n'
import { clipboard, ipcMain, Notification, screen } from 'electron'
import { execFile } from 'child_process'
import { memoryIsLow } from '../../shared/idleTabs'
import { OutputQueue } from '../terminal/outputQueue'
import { EventEmitter } from 'events'
import { readFile } from 'fs/promises'
import { SettingsStore } from '../settings/settings'
import { TmuxBackend } from '../terminal/tmux'
import { Lifecycle } from '../app/lifecycle'
import { openExternalHttp } from '../app/window'

interface Dependencies {
  life: Lifecycle
  settingsStore: SettingsStore
  hub: EventEmitter
  backend: TmuxBackend
  output: OutputQueue
}

export function registerSystemIpc({ life, settingsStore, hub, backend, output }: Dependencies) {
  ipcMain.handle('system:low-memory', async () =>
    readFile('/proc/meminfo', 'utf8').then(memoryIsLow, () => false)
  )
  ipcMain.on('app:size', (_e, w, h) => {
    if (!life.mainWindow || !Number.isInteger(w) || !Number.isInteger(h)) return
    const { width, height } = screen.getDisplayMatching(life.mainWindow.getBounds()).workArea
    life.mainWindow.setSize(Math.min(width, Math.max(w, 720)), Math.min(height, Math.max(h, 480)))
  })
  let lastNotification = 0
  const notifyTask = (code: number, seconds: number) => {
    if (
      !settingsStore.get().taskNotifications ||
      !Notification.isSupported() ||
      !Number.isInteger(code) ||
      !Number.isInteger(seconds) ||
      seconds < 10 ||
      Date.now() - lastNotification < 3000
    )
      return
    lastNotification = Date.now()
    new Notification({
      title: code === 0 ? tr('终端任务完成') : tr('终端任务失败'),
      body: tr('耗时 {0} 秒，退出码 {1}', seconds, code)
    }).show()
  }
  hub.on('background:complete', notifyTask)
  ipcMain.on('task:complete', (_e, code: number, seconds: number) => notifyTask(code, seconds))
  ipcMain.handle('app:diagnostics', async () => {
    const tmux = await new Promise<string>(
      (resolve) =>
        void execFile('tmux', ['-V'], { timeout: 1500 }, (err, version) =>
          resolve(err ? 'unavailable' : version.trim())
        )
    )
    const panes = await backend.paneIndex().catch(() => [])
    return JSON.stringify(
      {
        version: __APP_VERSION__,
        build: __BUILD_INFO__,
        tmux,
        platform: process.platform,
        arch: process.arch,
        electron: process.versions.electron,
        chrome: process.versions.chrome,
        session: process.env.XDG_SESSION_TYPE ?? 'unknown',
        scaleFactors: screen.getAllDisplays().map((d) => d.scaleFactor),
        gpuRequested: settingsStore.get().gpuRendering,
        gpuOnDemand: settingsStore.get().gpuOnDemand,
        scrollback: settingsStore.get().scrollbackLines,
        transport: backend.transport,
        nativeBytes: backend.nativeBytes,
        scrollbackBudget: settingsStore.get().scrollbackBudget,
        dataChunks: output.received,
        dataMessages: output.sent,
        panes: panes.length,
        parkedPanes: panes.filter((p) => p.parked).length
      },
      null,
      2
    )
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
}
