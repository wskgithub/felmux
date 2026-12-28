import { tr } from '../../shared/i18n'
import { BrowserWindow, dialog } from 'electron'
import { SettingsStore } from '../settings/settings'
import { SessionStore } from '../session/session'
import { TmuxBackend, type TermInfo } from '../terminal/tmux'
import type { OpenDirRequest, SessionTab, SessionUiSync, TabGroup } from '../../shared/types'

// 同一个主窗口从冷启动到退出共享的状态，渲染进程重载时保留。
export class Lifecycle {
  mainWindow: BrowserWindow | null = null
  panelKeys = new Set<string>()

  // 外部目录请求（CLI --open-dir= / 第二次启动）的排队区：
  // 渲染层 session:restore 之前先入队，之后就绪后直接推送，避免事件丢失。
  // agentId 存在 = 在该目录启动指定 agent（Nautilus 子菜单 / CLI --agent=）
  pendingOpenDirs: OpenDirRequest[] = []
  rendererReady = false
  freshBackend?: Promise<boolean>
  restoringView = false

  // ── 会话保持：渲染层最后上报的 UI 态（标签顺序/固定/分组/改名/活跃），主进程
  // 与后端 windowId 对账后落盘 sessions.json。isolatedRun（smoke/e2e）不读写，
  // 避免测试进程污染真实会话 ──
  lastSync: SessionUiSync | null = null
  // 附着恢复的标签（backend.start 的返回值），渲染层启动时经 session:restore 拉取
  restoredTabs: TermInfo[] | null = null
  // 正常退出先将保留项转入 background 并清空 tabs。仍登记在前台的窗口来自中断的会话。
  interruptedTabs: SessionTab[] = []
  // 后端就绪 promise：session:restore 必须等它（渲染层 load 与后端附着并行，
  // 抢跑会拿到 null 误走裸启动）
  backendStarted: Promise<TermInfo[]> | null = null
  // 关窗确认进行中：避免连点关闭把对话框堆起来。用户取消或只关空闲标签后清掉
  quitPrompting = false
  // 退出路径已经自己 dispose 过：第二次 close / window-all-closed 不再杀后台
  closeFinished = false
  finishing = false
}

export function createSessionLifecycle(
  life: Lifecycle,
  backend: TmuxBackend,
  sessionStore: SessionStore,
  settingsStore: SettingsStore,
  skipPersistence: () => boolean
) {
  /** 组装并落盘当前会话：前台标签顺序/UI 态取 life.lastSync（渲染层权威），窗口映射取后端
    实况；后台标签取停泊快照（含分组，前台把组剪掉后仍写得回）。两边都空才清记录。
    prompt 缺省沿用存档里的值，退出路径用显式参数覆盖 */
  function persistSession(opts?: {
    promptRestore?: boolean
    exiting?: Set<string>
    parking?: string
  }): boolean {
    if (skipPersistence()) return true
    if (life.closeFinished || (life.finishing && !opts?.exiting)) return false
    const desc = backend.describe()
    // 尚未附着或控制通道中断都不能证明旧会话已经结束。
    if (!desc) return !opts?.parking && !opts?.exiting?.size
    const winIds = backend.windowIds()
    const tabs: SessionTab[] = []
    const seen = new Set<string>()
    for (const t of life.lastSync?.tabs ?? []) {
      const w = winIds.get(t.id)
      if (!w || seen.has(t.id)) continue
      seen.add(t.id)
      tabs.push({ ...t, windowId: w })
    }
    for (const [id, w] of winIds) {
      if (seen.has(id)) continue
      const info = backend.tabInfo(id)
      if (info) tabs.push({ ...info, windowId: w })
    }
    const parked = backend.backgroundSnapshot()
    const background = parked.map((p) => p.tab)
    if (opts?.parking) {
      const i = tabs.findIndex((t) => t.id === opts.parking)
      if (i < 0) return false
      background.push(...tabs.splice(i, 1))
    }
    if (opts?.exiting) {
      // 先提交退出后的目标状态，成功后才允许关闭窗口或断开控制连接。
      for (const t of tabs) if (opts.exiting.has(t.id)) background.push(t)
      tabs.length = 0
    }
    if (tabs.length === 0 && background.length === 0) return sessionStore.clear()
    const groupMap = new Map<string, TabGroup>()
    for (const g of life.lastSync?.groups ?? []) groupMap.set(g.id, g)
    for (const p of parked) if (p.group) groupMap.set(p.group.id, p.group)
    const referenced = new Set([...tabs, ...background].map((t) => t.groupId).filter((g): g is string => !!g))
    const groups = [...groupMap.values()].filter((g) => referenced.has(g.id))
    const sync = life.lastSync
    const activeId =
      tabs.length === 0 ? '' : sync && tabs.some((t) => t.id === sync.activeId) ? sync.activeId : tabs[0]!.id
    const promptRestore = opts?.promptRestore ?? sessionStore.get()?.promptRestore ?? false
    return sessionStore.update({ ...desc, tabs, background, groups, activeId, promptRestore })
  }

  /** 停泊一个前台标签时用的 UI 快照：标题/固定/分组以渲染层上报为准 */
  function parkPatch(id: string): {
    title?: string
    color?: string
    pinned?: boolean
    groupId?: string
    renamed: boolean
    group?: TabGroup
  } {
    const t = life.lastSync?.tabs.find((x) => x.id === id)
    const group = t?.groupId ? life.lastSync?.groups.find((g) => g.id === t.groupId) : undefined
    return {
      title: t?.title,
      color: t?.color,
      pinned: t?.pinned,
      groupId: t?.groupId,
      renamed: !!t?.renamed,
      group
    }
  }

  async function finishForegroundQuit(opts: { parkBusy: boolean; prompt: boolean }): Promise<void> {
    // 断线时不能把未确认的窗口当作已结束，也不能用空快照覆盖可恢复的会话。
    if (backend.disconnected) return backend.dispose({ keep: true })
    const { busy, idle } = await backend.classifyForeground()
    if (backend.disconnected) return backend.dispose({ keep: true })
    const exiting = new Set(opts.parkBusy ? busy : [])
    const keep = exiting.size > 0 || backend.backgroundCount() > 0
    if (!persistSession({ promptRestore: opts.prompt, exiting }) && keep) {
      throw new Error(tr('无法保存后台会话，请检查配置目录的写入权限和磁盘空间。'))
    }
    for (const id of [...idle, ...busy]) {
      if (exiting.has(id)) backend.park(id, parkPatch(id))
      else backend.kill(id, { silent: true })
    }
    await backend.dispose({ keep })
  }

  // 退出流程只允许一个进行中。保存失败时不关闭任何终端，让用户能重试。
  async function quitForeground(parkBusy = false): Promise<void> {
    if (life.closeFinished || life.finishing) return
    life.finishing = true
    try {
      await finishForegroundQuit({ parkBusy, prompt: parkBusy })
      life.closeFinished = true
      life.mainWindow?.close()
    } catch (e) {
      console.error('[session] quit cancelled:', e)
      dialog.showErrorBox(tr('无法退出，终端已保留'), e instanceof Error ? e.message : String(e))
    } finally {
      life.finishing = false
      life.quitPrompting = false
    }
  }

  async function considerQuit(explicit = false): Promise<void> {
    if (life.quitPrompting || life.finishing || life.closeFinished) return
    life.quitPrompting = true
    if (backend.disconnected) return quitForeground()
    await life.backendStarted?.catch(() => undefined)
    if (
      (explicit || settingsStore.get().keepSessionOnExit) &&
      (await backend.classifyForeground()).busy.length
    ) {
      life.mainWindow?.webContents.send('session:quit-prompt')
      return
    }
    await quitForeground()
  }

  return { persistSession, parkPatch, finishForegroundQuit, quitForeground, considerQuit }
}
export type SessionActions = ReturnType<typeof createSessionLifecycle>
