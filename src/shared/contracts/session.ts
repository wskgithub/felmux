import type { TermInfo, TabGroup } from './terminal'
import type { OpenDirRequest } from './settings'

// sessions.json 里单个标签的持久化形态：TermInfo 的超集（多 windowId 用于
// 附着时与 tmux list-windows 对账、renamed 保留「手动改名后 shell 标题不再覆盖」语义）
export interface SessionTab {
  id: string
  profileId: string
  title: string
  color?: string
  pinned?: boolean
  groupId?: string
  renamed?: boolean
  windowId: string
}

// 后台终端列表的一行：标题来自停泊时的标签，命令与工作目录是打开列表时向 tmux 现查的
export interface PaneSummary {
  profileId?: string
  id: string
  tabId: string
  command: string
  cwd: string
  running: boolean
  parked: boolean
  active: boolean
  layout: string
}

export interface CommandStatus {
  started?: number
  code?: number
  seconds?: number
}

export interface ResourceRow {
  id: string
  tabId: string
  title: string
  parked: boolean
  bytes: number
  stats: BackgroundTerm['resources']
}

export interface BackgroundTerm {
  resources?: { seconds: number; kib: number; percent: number }
  id: string
  title: string
  command: string
  cwd: string
  tasks: CommandStatus[]
}

// 把一个后台终端拉回前台：标签本体 + 停泊时记下的改名标记与分组（组可能已不在前台）
export interface UnparkedTab {
  tab: TermInfo
  renamed: boolean
  group?: TabGroup
}

export interface SessionStart {
  dirs: OpenDirRequest[]
  restored?: RestoredSession
  created?: TermInfo
}

// 会话恢复数据（session:restore 一次性返回给渲染层）
export interface RestoredSession {
  interrupted?: boolean
  missing?: string[]
  tabs: TermInfo[]
  groups: TabGroup[]
  activeId: string
  renamed: string[]
  // 上次是「运行中的终端移到后台」后退出：这次启动要先问要不要把后台终端拉回前台
  promptRestore: boolean
}

// 渲染层上报的标签 UI 态快照（session:sync，debounce 合并后全量推送）
export interface SessionUiSync {
  tabs: Array<{
    id: string
    profileId: string
    title: string
    color?: string
    pinned?: boolean
    groupId?: string
    renamed?: boolean
  }>
  groups: TabGroup[]
  activeId: string
}

// sessions.json：应用退出保留会话后，下次启动按
// socketName 重连既有 tmux 服务器、按 tabs[].windowId 对账恢复前台标签。
// background 是已移到后台的标签（不进标签栏）；promptRestore 只在
// 「退出时选择把运行中的终端移到后台」之后为 true，用户回答过一次就清掉
export interface PersistedSession {
  version: 1
  socketName: string
  sessionName: string
  ownerPid: number
  savedAt: string
  tabs: SessionTab[]
  background: SessionTab[]
  groups: TabGroup[]
  activeId: string
  promptRestore: boolean
}
