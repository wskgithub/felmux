import { language } from '../../shared/i18n'
import { SafeStart } from '../settings/recovery'
import { app, ipcMain, nativeTheme } from 'electron'
import { SettingsStore, listMonospaceFonts } from '../settings/settings'
import { ThemeRegistry } from '../settings/themes'
import { TmuxBackend } from '../terminal/tmux'
import { Lifecycle } from '../app/lifecycle'

interface Dependencies {
  settingsStore: SettingsStore
  life: Lifecycle
  backend: TmuxBackend
  themes: ThemeRegistry
  applyLanguage: () => void
}

export function registerSettingsIpc({ settingsStore, life, backend, themes, applyLanguage }: Dependencies) {
  ipcMain.handle('settings:recovery', () => settingsStore.recoveryState())
  ipcMain.handle('settings:checkpoint', () => settingsStore.checkpoint())
  ipcMain.handle('settings:safe-start', (_e, value: unknown) => {
    if (typeof value !== 'boolean') throw Error('Invalid request')
    return new SafeStart(app.getPath('userData')).set(value)
  })
  ipcMain.handle('settings:language', () => language())
  ipcMain.handle('settings:get', () => settingsStore.get())
  ipcMain.handle('settings:set', (_e, patch: unknown) => {
    const prev = settingsStore.get()
    const next = settingsStore.set(patch)
    if (next.language !== prev.language) {
      applyLanguage()
      life.mainWindow?.webContents.send('language:changed', language())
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
}
