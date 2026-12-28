import type { AppSettings } from '../contracts/settings'

// 回滚行数取值域（主进程 sanitize 钳制 + 设置页输入校验共用，共享单源）。
// 上限 100 万的依据：历史实存在 tmux 服务端进程内存里（后台标签不占渲染层
// 缓冲），满宽行 KB 级、1M 行即 GB 级；tmux 硬上限是 2^31-1，但把它暴露成
// 可输入值等于给 OOM 留门。下限 100 保证「基本不留历史」仍可用而不踩
// history-limit=0 的退化语义
export const SCROLLBACK_MIN = 100
export const SCROLLBACK_MAX = 1000000

// 主进程 settings.ts 的兜底值，渲染层 App 也用它做异步加载前的初值
//（避免终端闪一下默认字体）——两边必须同源
export const DEFAULT_SETTINGS: AppSettings = {
  language: 'system',
  fontFamily: '',
  fontSize: 14,
  scrollbackLines: 2000,
  scrollbackBudget: 0,
  idleMinutes: 0,
  preferActive: false,
  tabPreview: false,
  connections: [],
  snapshotCount: 2,
  autoWorkspace: false,
  defaultProfileId: '',
  theme: 'dark',
  importedThemes: [],
  darkTheme: 'mocha',
  lightTheme: 'latte',
  keepSessionOnExit: true,
  groupBroadcast: false,
  shortcuts: {},
  profileShortcuts: {},
  shellIntegration: false,
  graphemes: false,
  commandHistory: false,
  historyDays: 0,
  historyExclusions: '',
  statusBar: true,
  statusDirectory: true,
  statusGit: true,
  statusTask: true,
  taskNotifications: false,
  shiftEnterCsi: false,
  confirmMultiline: true,
  sidebarVisible: false,
  gpuRendering: true,
  gpuOnDemand: true,
  osc52Copy: true,
  customAgents: [],
  hiddenAgents: []
}
