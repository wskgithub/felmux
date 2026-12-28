import { tr } from '../../shared/i18n'
import { ipcMain, Notification } from 'electron'
import { ProfileRegistry, type Profile } from '../settings/profiles'
import { SettingsStore } from '../settings/settings'
import { agentName, listAgents } from '../settings/agents'
import { TmuxBackend } from '../terminal/tmux'
import { existingDir } from '../app/directories'
import { type SessionActions } from '../app/lifecycle'

interface Dependencies {
  registry: ProfileRegistry
  settingsStore: SettingsStore
  backend: TmuxBackend
  agentProfile: (id: string) => Profile | undefined
  persistSession: SessionActions['persistSession']
}

export function registerAgentsIpc({
  registry,
  settingsStore,
  backend,
  agentProfile,
  persistSession
}: Dependencies) {
  /** agent 解析失败时的系统通知：Nautilus 侧探测与主进程此刻的 PATH 视角可能
    不一致（或刚被卸载），点击不能无声无效——回退已开普通终端，这里说明原因 */
  function notifyAgentFallback(name: string): void {
    try {
      if (!Notification.isSupported()) return
      new Notification({ title: 'Felmux', body: tr('未找到 {0} 命令，已在该目录打开普通终端', name) }).show()
    } catch {
      // 通知失败不影响回退动作本身
    }
  }

  /** agent 回退标签用的默认 profile：与渲染层 newTab 的默认选择同规则
（settings.defaultProfileId 优先，失效取首个可用） */
  function defaultProfileForFallback(): Profile {
    const s = settingsStore.get()
    const def = s.defaultProfileId ? registry.get(s.defaultProfileId) : undefined
    return (
      (def && def.available !== false ? def : undefined) ??
      registry.list().find((p) => p.available !== false) ??
      registry.list()[0] ?? { id: 'sh', name: 'sh', command: '/bin/sh' }
    )
  }

  // AI Agent 列表：每次调用重探（$PATH + 常见全局 bin 目录），右键菜单/设置页
  // 打开时拉取——运行中新装的 agent 无需重启即入菜单
  ipcMain.handle('agents:list', () => listAgents(settingsStore.get()))

  // 新标签启动 agent：cwd 取 opts.dir（外部指定）或 opts.fromTermId 所在 pane
  // 的实际工作目录（右键菜单）。渲染层只传 agent id，命令体由主进程注册表
  // （内置 agents.json / 设置页自定义条目）解析——与 term:create 同一安全约定。
  // 解析失败回退默认 shell 标签 + 系统通知
  ipcMain.handle('agent:launch', async (_e, agentId: unknown, opts?: unknown) => {
    if (typeof agentId !== 'string' || !agentId) throw new Error('agent:launch: bad agent id')
    const o = (typeof opts === 'object' && opts !== null ? opts : {}) as {
      dir?: unknown
      fromTermId?: unknown
    }
    let cwd: string | undefined
    if (typeof o.dir === 'string') cwd = existingDir(o.dir) ?? undefined
    if (!cwd && typeof o.fromTermId === 'string') {
      cwd = (await backend.paneCwdOf(o.fromTermId)) ?? undefined
    }
    const profile = agentProfile(agentId)
    if (!profile) {
      const info = await backend.create(defaultProfileForFallback(), cwd)
      persistSession()
      notifyAgentFallback(agentName(agentId, settingsStore.get()))
      return info
    }
    const info = await backend.create(profile, cwd)
    info.title = profile.name
    persistSession()
    return info
  })
}
