import { tr } from '../../shared/i18n'
import { dialog, ipcMain } from 'electron'
import { writeFile } from 'fs/promises'
import { extname } from 'path'
import { ProfileRegistry, type Profile } from '../settings/profiles'
import { requiredDir } from '../app/directories'

interface Dependencies {
  registry: ProfileRegistry
  resolveProfile: (id: string) => Profile | undefined
}

export function registerWorkspaceIpc({ registry, resolveProfile }: Dependencies) {
  ipcMain.handle('text:save', async (_e, kind, text) => {
    const keys = kind === 'keys'
    if (
      (!keys && kind !== 'log') ||
      typeof text !== 'string' ||
      Buffer.byteLength(text) > (keys ? 65536 : 16 << 20)
    )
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
    if (typeof json !== 'string' || Buffer.byteLength(json) > 2 * 1024 * 1024)
      throw Error(tr('工作区超过 2 MiB'))
    const { filePath, canceled } = await dialog.showSaveDialog({
      defaultPath: 'workspace.json',
      filters: [{ name: tr('工作区'), extensions: ['json'] }]
    })
    if (canceled || !filePath) return false
    if (extname(filePath).toLowerCase() !== '.json') throw Error(tr('请选择 JSON 文件'))
    await writeFile(filePath, json, { mode: 0o600 })
    return true
  })
  ipcMain.handle(
    'workspace:check',
    async (_e, profiles: string[], directories: string[], localOnly: boolean) => {
      if (
        !Array.isArray(profiles) ||
        profiles.length > 100 ||
        profiles.some((id) => typeof id !== 'string') ||
        !Array.isArray(directories) ||
        directories.length > 6400
      )
        throw Error(tr('工作区模板无效'))
      registry.refresh()
      const unavailable = profiles.filter((id) => {
        const profile = resolveProfile(id)
        return (
          !profile ||
          profile.available === false ||
          (localOnly &&
            (!['bash', 'zsh', 'fish', 'pwsh'].includes(id) ||
              profile.command?.split('/').at(-1) !== id ||
              !!profile.args?.length))
        )
      })
      const paths = await Promise.all(directories.map((dir) => requiredDir(dir).catch(() => null)))
      return { unavailable, paths }
    }
  )
}
