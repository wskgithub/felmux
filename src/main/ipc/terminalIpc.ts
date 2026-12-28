import { ipcMain } from 'electron'
import { resolveFileLink } from '../terminal/fileLink'
import { OutputQueue } from '../terminal/outputQueue'
import { TmuxBackend, type TermInfo } from '../terminal/tmux'
import { type SessionActions } from '../app/lifecycle'

interface Dependencies {
  backend: TmuxBackend
  output: OutputQueue
  createTerm: (profileId: string, cwd?: unknown) => Promise<TermInfo>
  persistSession: SessionActions['persistSession']
  trackInput: () => void
}

export function registerTerminalIpc({
  backend,
  output,
  createTerm,
  persistSession,
  trackInput
}: Dependencies) {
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

  ipcMain.on('term:parsed', (_e, id, token) => output.parsed(id, token))
  ipcMain.on('term:visible', (_e, ids) => {
    if (Array.isArray(ids) && ids.every((id) => typeof id === 'string')) output.setVisible(ids)
  })
  ipcMain.handle('term:create', (_e, profileId: string, cwd?: unknown) => createTerm(profileId, cwd))
  ipcMain.on('term:input', (_e, id: string, data: string | Uint8Array) => {
    if (typeof data !== 'string' && !(data instanceof Uint8Array)) return
    if (__E2E__) trackInput()
    backend.write(id, data)
  })

  ipcMain.on('term:resize', (_e, id: string, cols: number, rows: number) => backend.resize(id, cols, rows))
  ipcMain.on('term:kill', (_e, id: string) => {
    output.flush()
    backend.kill(id)
    persistSession() // 窗口集合变化即时落盘，崩溃后恢复面最小
  })
}
