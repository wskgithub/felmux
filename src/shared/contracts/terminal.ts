export interface Profile {
  id: string
  name: string
  command?: string
  args?: string[]
  env?: Record<string, string>
  cwd?: string
  color?: string
  // PATH 探测结果：主进程注入，渲染层用它把不可用的 shell 项置灰
  available?: boolean
}

export interface TermInfo {
  id: string
  profileId: string
  title: string
  color?: string
  // 以下为渲染层 UI 态（固定/分组），由渲染层经 session:sync 上报、随会话持久化
  pinned?: boolean
  groupId?: string
}

// 标签分组（原渲染层 api.ts 私有，会话持久化后主进程也要读写，提升到共享）
export interface TabGroup {
  id: string
  name: string
  color: string
  collapsed?: boolean
}

// 分屏方向：h = 左右并排（tmux split-window -h）、v = 上下堆叠（默认方向）
export type SplitDir = 'h' | 'v'

// 单个 pane 的权威几何（tmux list-panes 的 cell 坐标）：id 是 pane 级 termId，
// 首个 pane 的 termId 恒等于 tabId（与 term:data/term:exit 通道协议一致）。
// x/y/left、cols/rows 为 window 内的绝对 cell 坐标（含 1-cell 分隔缝的占位）
export interface PaneGeom {
  profileId?: string
  readOnly?: boolean
  caption?: string
  active?: boolean
  id: string
  x: number
  y: number
  cols: number
  rows: number
  // 窗格放大态（resize-pane -Z）：只标在被放大的 pane 上（tmux 侧 window 级
  // zoom 标志 ∩ 活跃 pane）。zoomed pane 的几何是满铺值（0,0,cols,rows = 窗口
  // 总尺寸），其余 pane 保留原布局几何供退出放大时还原
  zoomed?: boolean
}
