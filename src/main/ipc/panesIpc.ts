import { ipcMain } from 'electron'
import { execFile } from 'child_process'
import { OutputQueue } from '../terminal/outputQueue'
import { isAbsolute } from 'path'
import { type Profile } from '../settings/profiles'
import { TmuxBackend } from '../terminal/tmux'
import { requiredDir } from '../app/directories'
import { type SessionActions } from '../app/lifecycle'

interface Dependencies {
  backend: TmuxBackend
  output: OutputQueue
  resolveProfile: (id: string) => Profile | undefined
  persistSession: SessionActions['persistSession']
}

export function registerPanesIpc({ backend, output, resolveProfile, persistSession }: Dependencies) {
  // 只检查当前窗格的本地目录。避免继承启动应用时外层仓库的定位变量。
  const gitCache = new Map<string, { expires: number; pending: ReturnType<typeof gitProject> }>()

  async function projectInfo(id: string, git: boolean) {
    const cwd = (await backend.paneCwdOf(id)) ?? ''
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
    const read = (...args: string[]) =>
      new Promise<string>((resolve) => {
        execFile('git', ['-C', cwd, ...args], { env, timeout: 1200, maxBuffer: 16384 }, (error, output) =>
          resolve(error ? '' : output.replace(/\n$/, ''))
        )
      })
    const root = await read('rev-parse', '--show-toplevel')
    if (!root || !isAbsolute(root) || /[\r\n]/.test(root)) return { cwd }
    const branch =
      (await read('symbolic-ref', '--short', '-q', 'HEAD')) || (await read('rev-parse', '--short', 'HEAD'))
    return { cwd, root, branch }
  }

  ipcMain.handle('pane:index', (_e, compact) => backend.paneIndex(compact === true))
  ipcMain.handle('pane:can-insert', (_e, id) => typeof id === 'string' && backend.canInsert(id))
  ipcMain.handle('pane:project', (_e, id, git) => projectInfo(id, git === true))
  ipcMain.handle('pane:transfer', (_e, from, to) => backend.transferPane(from, to))
  ipcMain.handle('pane:swap', (_e, from, to) => backend.swapPanes(from, to))
  ipcMain.handle('pane:arrange', (_e, id, layout) => backend.arrangePanes(id, layout))
  ipcMain.on('pane:snooze', (_e, id) => {
    output.flush()
    backend.snooze(id)
  })
  ipcMain.handle('pane:resources', () => backend.resources())
  ipcMain.handle('pane:protect', (_e, id, value) => backend.protectPane(id, value))
  ipcMain.handle('pane:layout', (_e, id, layout) => backend.restoreLayout(id, layout))
  // 分屏：在 fromId pane 的右侧（h）/下方（v）分出新 pane。profile 沿 tab 的
  // 记录由主进程侧注册表解析（渲染层只传 id 引用，命令面与 term:create 一致）
  ipcMain.on('pane:name', (_e, id, name) => backend.namePane(id, name))
  ipcMain.handle(
    'pane:split',
    async (_e, tabId: string, fromId: string, dir: string, cwd?: unknown, profileId?: string) => {
      const info = backend.tabInfo(tabId)
      if (!info) throw new Error(`tab not found: ${tabId}`)
      const profile = resolveProfile(profileId ?? backend.paneProfile(fromId) ?? info.profileId)
      if (!profile) throw new Error(`profile not found: ${info.profileId}`)
      return backend
        .splitPane(
          tabId,
          fromId,
          dir === 'h' ? 'h' : 'v',
          profile,
          cwd === undefined ? undefined : await requiredDir(cwd)
        )
        .then((id) => {
          persistSession() // 与 term:create 同节拍（pane 挂在既有 window 上，对账幂等）
          return id
        })
    }
  )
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
