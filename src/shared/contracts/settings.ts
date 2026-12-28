import type { ThemeOption, ThemeDef } from './themes'
import type { LanguagePreference } from '../i18n'

// ── AI Agent CLI（终端右键子菜单 / Nautilus 右键子菜单的启动目标）──
// 内置注册表单源是 src/shared/agents.json：主进程 TS 直接 import，Nautilus
// python 扩展读 deb/rpm 装到 /usr/share/nautilus-python/extensions/ 的同一份
// （fpm 原样拷贝），三端零漂移。此处只放跨进程类型，探测逻辑归 main/agents.ts
export interface CustomAgent {
  id: string
  name: string
  // 启动命令（首项 + 参数）：字符集白名单在 settings.ts sanitize（禁 shell 元字符）
  argv: string[]
}

// agents:list 下发条目：命令体（argv）不出主进程——渲染层只拿展示与可用性
export interface AgentEntry {
  id: string
  name: string
  builtIn: boolean
  // 可执行文件可寻址（$PATH + agents.json 的 extraBinDirs）
  available: boolean
  resolvedPath: string | null
  // 本机有使用痕迹（hintDirs 配置目录存在）：仅用于排序/设置页提示，不参与 available
  usedHint: boolean
}

// cli:open-dir / session:restore 的排队请求：agentId 存在 = 在 dir 启动该 agent
//（Nautilus 子菜单 / CLI --agent=），否则 = 原有「打开目录」语义
export interface OpenDirRequest {
  dir: string
  agentId?: string
}

export interface SshConnection {
  id: string
  name: string
  host: string
  user: string
  port: string
  keepAlive: boolean
}

export interface AppSettings {
  language: LanguagePreference
  // 空串 = 自动（渲染层解析为 Nerd Font 优先栈，见 renderer/fonts.ts）
  fontFamily: string
  fontSize: number
  // 默认 profile id（对应 profiles.json），空串 = 未设置（+ 打开菜单）。
  // 只做字符串清洗，不校验存在性：profile 列表归 ProfileRegistry 管，
  // 消费方（渲染层）拿不到时自行回退，避免两份配置互相锁死
  defaultProfileId: string
  // 界面主题三态：深/浅/跟随系统。主进程把它映射到 nativeTheme.themeSource，
  // 同时驱动 Linux 窗口装饰（darkTheme）与渲染层 prefers-color-scheme
  theme: ThemeOption
  // 深/浅两端各自的配色方案 id（themes 目录数据化的选择项）：跟随系统时
  // 系统深用 darkTheme、系统浅用 lightTheme，两端独立。只做字符串清洗，
  // 不校验存在性——方案列表归 ThemeRegistry 管，渲染层解析不到时回退内建
  importedThemes: ThemeDef[]
  darkTheme: string
  lightTheme: string
  // 退出时保留 tmux 会话（下次启动附着恢复）。Ctrl+Shift+Q 可随时显式终结
  keepSessionOnExit: boolean
  // 组内广播输入总开关（默认关）：开启后组头出现广播开关，广播中的组内
  // 任一标签的键盘输入会同时发往全组。广播态本身不持久化——重启即复位，
  // 避免用户忘记广播开着而误向多台机器输入
  groupBroadcast: boolean
  shortcuts: Record<string, string>
  profileShortcuts: Record<string, Record<string, string>>
  shellIntegration: boolean
  graphemes: boolean
  commandHistory: boolean
  historyDays: number
  historyExclusions: string
  statusBar: boolean
  statusDirectory: boolean
  statusGit: boolean
  statusTask: boolean
  taskNotifications: boolean
  shiftEnterCsi: boolean
  confirmMultiline: boolean
  // 标签分组侧栏树视图（默认关）：开启后左侧显示「组→标签」树形面板并
  // 隐藏顶部标签栏（侧栏承担全部管理）。仅布局偏好，不涉会话数据
  sidebarVisible: boolean
  // GPU 渲染（默认开）：终端优先用 WebGL 渲染器（addon-webgl），创建失败
  //（驱动不支持/被开关禁用）或运行中上下文丢失时自动回退 DOM 渲染器，功能
  // 不受影响；关闭后一律 DOM 渲染。即时生效，不重建已开终端
  gpuRendering: boolean
  gpuOnDemand: boolean
  // 终端程序写系统剪贴板（OSC 52，默认开）：任意 pane 内程序（含 ssh 远端
  // 经转发到达的序列）输出的 OSC 52 可把文本写入系统剪贴板——ssh 远程复制
  // 的主通路。有 1MB 解码上限防滥用；读方向（'?' 查询）一律不响应，剪贴板
  // 内容不外流。即时生效，不重建已开终端
  osc52Copy: boolean
  // 单终端回滚历史行数上限，三处同源消费（改值须三处同时生效，见 SCROLLBACK_MAX）：
  // 1) 渲染层 xterm scrollback（TermView，热应用）
  // 2) tmux 服务端 history-limit（pane 创建时的真实容量上限，启动/改值时下发全局）
  // 3) 会话回放 capture-pane 行数（TmuxBackend.takeReplay）
  scrollbackLines: number
  scrollbackBudget: number
  idleMinutes: number
  preferActive: boolean
  tabPreview: boolean
  connections: SshConnection[]
  snapshotCount: number
  autoWorkspace: boolean
  // 自定义 AI Agent 条目（设置页增删）：id 由渲染层生成（c- 前缀），与内置
  // 注册表合并后进「启动 AI Agent」子菜单；Nautilus 右键子菜单也会读它
  customAgents: CustomAgent[]
  // 被隐藏的 agent id（内置或自定义）：不出现在子菜单（设置页可再开）
  hiddenAgents: string[]
}

export type RecoveryKind = 'upgrade' | 'previous' | 'import'
export interface RecoveryPoint {
  kind: RecoveryKind
  at: number
  release: string
  settings: AppSettings
}
export interface RecoveryState {
  damaged: boolean
  backupFailed: boolean
  points: RecoveryPoint[]
}
export interface HealthSnapshot {
  tmux: string
  connection: 'ready' | 'connecting' | 'failed'
  transport: 'rust' | 'typescript'
  panes: number
  parkedPanes: number
  uptime: number
  pss: number | null
  gpuOff: boolean
  safePlugins: boolean
  queued: boolean
}
