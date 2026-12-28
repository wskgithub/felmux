import { language } from '../../shared/i18n'
import { ipcMain } from 'electron'
import { OutputQueue } from '../terminal/outputQueue'
import { sshProfile } from '../../shared/ssh'
import { findOnPath, ProfileRegistry } from '../settings/profiles'
import { SettingsStore } from '../settings/settings'
import { ThemeRegistry } from '../settings/themes'
import { PluginRegistry } from '../plugins/plugins'
import type { CreateTerm } from './types'
import { TmuxBackend } from '../terminal/tmux'
import type { StartupState } from '../../shared/types'
import { Lifecycle } from '../app/lifecycle'

interface Dependencies {
  life: Lifecycle
  settingsStore: SettingsStore
  registry: ProfileRegistry
  plugins: PluginRegistry
  themes: ThemeRegistry
  backend: TmuxBackend
  output: OutputQueue
  createTerm: CreateTerm
}

export function registerStartupIpc({
  life,
  settingsStore,
  registry,
  plugins,
  themes,
  backend,
  output,
  createTerm
}: Dependencies) {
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
    const fresh = firstDocument && life.freshBackend
    firstDocument = false
    const state: StartupState = {
      language: language(),
      gpuOff: settingsStore.gpuOff,
      configWarning: settingsStore.damaged || settingsStore.backupFailed,
      settings: settingsStore.get(),
      profiles: profiles(),
      themes: themes.list(),
      plugins: plugins.list()
    }
    // Preload runs while Chromium is still parsing the UI. Only overlap an
    // ordinary local shell with that work. Explicit profiles, external requests,
    // restored sessions and slow tmux servers use the normal handshake.
    if (
      fresh &&
      !life.pendingOpenDirs.length &&
      !state.settings.defaultProfileId &&
      !backend.disconnected &&
      !life.finishing
    ) {
      const first = state.profiles.find(
        (p) => p.available !== false && !state.settings.connections.some((c) => c.id === p.id)
      )
      if (
        first &&
        first.command === first.id &&
        ['bash', 'zsh', 'fish', 'sh'].includes(first.id) &&
        !first.args?.length &&
        !first.cwd &&
        !first.env
      ) {
        // Never hold up the UI waiting for a slow server. A late start will
        // be handled by session:restore, including any queued CLI requests.
        const timeout = new Promise<false>((resolve) => {
          setTimeout(() => resolve(false), 35)
        })
        const ready = await Promise.race([fresh, timeout])
        if (
          !ready ||
          life.pendingOpenDirs.length ||
          backend.disconnected ||
          life.restoringView ||
          life.finishing ||
          life.quitPrompting
        )
          return state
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
}
