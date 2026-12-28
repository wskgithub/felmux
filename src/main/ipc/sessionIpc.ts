import { tr } from '../../shared/i18n'
import { dialog, ipcMain } from 'electron'
import { OutputQueue } from '../terminal/outputQueue'
import { SessionStore } from '../session/session'
import { TmuxBackend, type TermInfo } from '../terminal/tmux'
import type { SessionStart, SessionUiSync } from '../../shared/types'
import { Lifecycle, type SessionActions } from '../app/lifecycle'

interface Dependencies {
  life: Lifecycle
  backend: TmuxBackend
  sessionStore: SessionStore
  output: OutputQueue
  createTerm: (profileId: string, cwd?: unknown) => Promise<TermInfo>
  actions: SessionActions
  skipPersistence: () => boolean
}

export function registerSessionIpc({
  life,
  backend,
  sessionStore,
  output,
  createTerm,
  actions,
  skipPersistence
}: Dependencies) {
  const { persistSession, parkPatch, quitForeground, considerQuit } = actions
  ipcMain.handle('background:rows', (_e, id) => (typeof id === 'string' ? backend.backgroundRows(id) : []))
  // 会话恢复：附着成功时返回前台标签与分组/活跃/改名态（一次性，取后即清）。
  // 后台标签不在这里面。promptRestore：上次「移到后台」退出后，这次要先问。
  // 先等后端就绪再读结果（见 life.backendStarted 注释）
  ipcMain.on('session:retry', () => backend.retryConnection())
  ipcMain.handle('session:restore', async (event, defaultProfile: unknown): Promise<SessionStart> => {
    // The renderer has subscribed to output. Keep external requests queued
    // through attachment so they cannot race the saved foreground tabs.
    life.restoringView = false
    output.finishStartup()
    // 首次附着失败可能早于渲染进程的事件订阅。
    if (backend.disconnected) event.sender.send('term:connection', backend.connectionState)
    if (life.backendStarted) await life.backendStarted.catch(() => undefined)
    if (life.restoredTabs?.length) await backend.refreshLayouts()
    const tabs = life.restoredTabs ?? []
    life.restoredTabs = null
    const saved = sessionStore.get()
    const promptRestore = !!saved?.promptRestore && backend.backgroundCount() > 0
    const interrupted = life.interruptedTabs.length > 0
    life.rendererReady = true
    const dirs = life.pendingOpenDirs.splice(0)
    if (tabs.length === 0 && !promptRestore && !interrupted) {
      // Start the default shell while React paints the window, in the same
      // round trip. Profile lookup and session persistence match Ctrl+Shift+T.
      if (!dirs.length && !backend.disconnected && typeof defaultProfile === 'string' && defaultProfile) {
        return { dirs, created: await createTerm(defaultProfile) }
      }
      return { dirs }
    }
    const ids = new Set(tabs.map((t) => t.id))
    const missing = life.interruptedTabs.filter((t) => !ids.has(t.id)).map((t) => t.title)
    life.interruptedTabs = []
    const restored = {
      interrupted,
      missing,
      tabs,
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
    if (typeof id !== 'string' || !backend.tabInfo(id) || life.finishing) return false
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
      life.quitPrompting = false
      return []
    }
    if (choice === 'idle') {
      const { idle } = await backend.classifyForeground()
      for (const id of idle) backend.kill(id, { silent: true })
      persistSession()
      life.quitPrompting = false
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
    if (skipPersistence()) return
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
    life.lastSync = p
    persistSession()
  })

  // Ctrl+Shift+Q：只结束前台并退出。已经在后台的终端不杀，用户从列表里自己关
  ipcMain.on('session:quit-all', () => {
    console.log('[session] quit-foreground requested')
    void considerQuit(true)
  })
}
