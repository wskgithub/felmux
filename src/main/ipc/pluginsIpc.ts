import { dialog, ipcMain, shell } from 'electron'
import { readFile, stat } from 'fs/promises'
import { parsePackage, summary as packageSummary } from '../plugins/pluginPackages'
import { PluginMarket } from '../plugins/pluginMarket'
import { readGit, readSystem } from '../plugins/pluginInsights'
import { PluginRegistry } from '../plugins/plugins'
import { PluginPermStore } from '../plugins/pluginPerms'
import { PluginStateStore } from '../plugins/pluginState'
import { forgetFolder, pluginFsCall, type PluginFsDeps } from '../plugins/pluginFs'
import { TmuxBackend } from '../terminal/tmux'
import { Lifecycle } from '../app/lifecycle'

interface Dependencies {
  life: Lifecycle
  plugins: PluginRegistry
  backend: TmuxBackend
  pluginPerms: PluginPermStore
  pluginState: PluginStateStore
  fsDeps: PluginFsDeps
}

export function registerPluginsIpc({
  life,
  plugins,
  backend,
  pluginPerms,
  pluginState,
  fsDeps
}: Dependencies) {
  ipcMain.on('plugins:panel-keys', (e, keys: unknown) => {
    if (e.sender !== life.mainWindow?.webContents || e.senderFrame !== e.sender.mainFrame) return
    if (Array.isArray(keys) && keys.length <= 8 && keys.every((s) => typeof s === 'string' && s.length < 64))
      life.panelKeys = new Set(keys)
  })
  // 声明式插件列表：每次调用重扫 plugins 目录（面板/菜单/设置页打开时拉取），
  // 附带 Tier 2 权限决策状态（entry 插件声明了 connect 才有）
  const insightJobs = new Set<string>()
  ipcMain.handle(
    'plugins:insight',
    async (_e, id: unknown, request: unknown, pane: unknown, kind: unknown) => {
      if (
        typeof id !== 'string' ||
        typeof request !== 'string' ||
        typeof pane !== 'string' ||
        (kind !== 'git' && kind !== 'system')
      )
        throw Error('invalid')
      const allowed = () => {
        const p = plugins.list().find((x) => x.id === id && x.requestId === request)
        return (
          p &&
          !p.disabled &&
          p.permDecision?.decided &&
          !p.permDecision.denied &&
          !p.permDecision.omit?.includes(kind) &&
          p.permissions?.terminal?.includes(kind)
        )
      }
      if (!allowed() || insightJobs.has(id) || insightJobs.size >= 6) throw Error('unavailable')
      insightJobs.add(id)
      try {
        const cwd = kind === 'git' ? await backend.paneCwdOf(pane) : undefined
        const result =
          kind === 'system'
            ? await readSystem()
            : cwd
              ? await readGit(cwd, id === 'git-workbench' && plugins.isBuiltin(id))
              : undefined
        if (!allowed() || !result) throw Error('unavailable')
        return result
      } finally {
        insightJobs.delete(id)
      }
    }
  )
  ipcMain.handle('plugins:issues', () => plugins.diagnostics())
  const catalog = __PLUGIN_CATALOG__
  const examples = new Map(catalog.map(({ id, raw }) => [id, raw]))
  const readSamples = () =>
    catalog.flatMap(({ id, license, sha256 }) => {
      const raw = examples.get(id)
      if (!raw) return []
      const pkg = parsePackage(raw)
      return pkg.id === id && pkg.digest === sha256
        ? [{ ...packageSummary(pkg), license, digest: sha256 }]
        : []
    })
  let catalogCache: ReturnType<typeof readSamples> | undefined
  const samples = () => (catalogCache ??= readSamples())
  const market = new PluginMarket()
  const checkMarket = (e: Electron.IpcMainInvokeEvent) => {
    if (
      process.argv.includes('--safe-plugins') ||
      e.sender !== life.mainWindow?.webContents ||
      e.senderFrame !== e.sender.mainFrame
    )
      throw Error('safe')
  }
  ipcMain.handle('plugins:market', async (e, source: string) => {
    checkMarket(e)
    try {
      return await market.load(source)
    } catch {
      throw Error('market-index')
    }
  })
  ipcMain.handle('plugins:download', async (e, id: string, digest: string) => {
    checkMarket(e)
    const raw = await market.download(id, digest).catch(() => {
      throw Error('market-package')
    })
    plugins.refresh()
    return plugins.packages.preview(raw)
  })
  ipcMain.handle('plugins:catalog', () => ({
    samples: samples(),
    safe: process.argv.includes('--safe-plugins')
  }))
  ipcMain.handle('plugins:preview', async (_event, example: unknown) => {
    if (process.argv.includes('--safe-plugins')) throw Error('safe')
    if (example) {
      const id = example === true ? 'focus-timer' : example
      if (typeof id !== 'string' || !samples().some((x) => x.id === id)) throw Error('unknown')
      return plugins.packages.preview(examples.get(id)!)
    }
    const pick = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Felmux', extensions: ['tmplugin'] }]
    })
    if (pick.canceled || !pick.filePaths[0]) return null
    const path = pick.filePaths[0]
    const st = await stat(path)
    if (!st.isFile() || st.size > 2_097_152) throw Error('size')
    return plugins.packages.preview(await readFile(path, 'utf8'))
  })
  ipcMain.handle('plugins:previous', (_e, id: unknown, digest: unknown) => {
    if (typeof id !== 'string' || typeof digest !== 'string') throw Error('stale')
    plugins.refresh()
    return plugins.packages.reviewPrevious(id, digest)
  })
  ipcMain.handle('plugins:install', (_e, digest: unknown) => {
    if (typeof digest !== 'string') throw Error('digest')
    plugins.refresh()
    plugins.packages.install(digest)
    plugins.refresh()
  })
  ipcMain.handle('plugins:remove', (_e, id: unknown, digest: unknown) => {
    if (typeof id !== 'string' || typeof digest !== 'string') throw Error('digest')
    plugins.refresh()
    if (!plugins.list().some((p) => p.id === id && p.packageDigest === digest)) throw Error('stale')
    pluginPerms.clear(id)
    plugins.packages.remove(id, digest)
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

  ipcMain.handle(
    'plugins:grant-perm',
    (_e, id: unknown, requestId: unknown, allow: unknown, choice: unknown) => {
      if (typeof id !== 'string' || typeof requestId !== 'string' || typeof allow !== 'boolean') return false
      return plugins.decide(id, requestId, allow, choice)
    }
  )

  // 插件 fs 通道（Tier 2 fs 权限）：渲染层只透传「插件 id + 操作名 + 参数」，
  // 权限 gate 与路径/大小防御全部在 pluginFs（主进程侧收口，见其文件头）。
  // 返回 {ok,value}|{ok,error}，永不 reject——帧桥把 error 串原样带给插件
  ipcMain.handle('plugins:fs-call', (_e, pluginId: unknown, op: unknown, args: unknown) =>
    pluginFsCall(fsDeps, pluginId, op, args)
  )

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
}
