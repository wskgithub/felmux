import type { Language, LanguagePreference } from './i18n'

// 主进程与渲染层共用的领域类型：此前 Profile/AppSettings/TermInfo 在
// main/profiles.ts、main/settings.ts、renderer/api.ts 三处各有一份，靠人肉同步，
// 任何一侧漂移 typecheck 都发现不了。此文件被两侧直接 import，加字段即全链路生效。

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

export type ThemeOption = 'dark' | 'light' | 'system'

// ── 自定义配色方案（themes 目录数据化）──
// UI 侧可覆盖的 CSS 变量白名单（index.css 的 :root 变量去掉 --shadow-lg——
// 完整 box-shadow 串无法安全校验，维持按深浅内建；color-scheme 非变量）
export type ThemeUiVar =
  | 'bg'
  | 'bg-deep'
  | 'bg-inset'
  | 'surface'
  | 'surface-hover'
  | 'text'
  | 'text-bright'
  | 'accent'
  | 'warn'
  | 'hairline'
  | 'hover-wash'
  | 'menu-bg'
  | 'kbd'
  | 'kbd-strong'
  | 'thumb'
  | 'thumb-hover'
  | 'thumb-active'

// 终端侧可覆盖的 xterm 颜色键（前景/光标/选区 + ANSI 16 色），键名与 ITheme 对齐
export type ThemeColorKey =
  | 'background'
  | 'foreground'
  | 'cursor'
  | 'cursorAccent'
  | 'selectionBackground'
  | 'selectionForeground'
  | 'black'
  | 'red'
  | 'green'
  | 'yellow'
  | 'blue'
  | 'magenta'
  | 'cyan'
  | 'white'
  | 'brightBlack'
  | 'brightRed'
  | 'brightGreen'
  | 'brightYellow'
  | 'brightBlue'
  | 'brightMagenta'
  | 'brightCyan'
  | 'brightWhite'

// themes/*.json 的文件形态：type 声明归属深/浅（跟随系统切换在两端各自生效），
// ui/terminal 均可缺省——缺省字段继承同侧内建（UI 靠 CSS 级联，终端靠解析时显式合并）
export interface ThemeFile {
  name: string
  type: 'dark' | 'light'
  ui?: Partial<Record<ThemeUiVar, string>>
  terminal?: Partial<Record<ThemeColorKey, string>>
}

// 加载后的完整方案：id 来自文件名 stem（内建为 mocha/latte）
export interface ThemeDef extends ThemeFile {
  id: string
  builtin: boolean
}

// ── 声明式插件（plugins 目录 manifest，零代码执行零网络）──
// 面板命令可映射的动作词汇：封闭集合，launch 的 profile 引用主进程侧注册表
// 解析（渲染层永远只传 id，不传命令体——term:create 不开新 spawn 面）
export type PluginAction =
  | { type: 'launch'; profile: string }
  | { type: 'open-settings' }
  | { type: 'toggle-sidebar' }
  | { type: 'set-theme'; mode: ThemeOption }
  | { type: 'set-scheme'; id: string }

// manifest 里的命令条目（id 为插件内局部 id，主进程校验后原样下发）
export interface PluginCommandDef {
  id: string
  label: string
  keywords?: string
  hint?: string
  action: PluginAction
}

// plugins:list 下发的插件信息：profiles 的 id 已重写为「插件id:局部id」防与
// 用户 profiles.json 撞车；themes 的 id 已命名空间化为「插件id/stem」
export interface PluginChoice { omit:string[]; session:boolean }
export type TerminalScope = 'git'|'system'|'selection'|'tasks'|'tabs' | 'output' | 'input' | 'create'

export interface PluginSummary {
  /** SHA-256 of the verified Ed25519 public key, independent of the author label. */
  signer?: string
  id: string
  name: string
  author?: string
  description?: string
  version?: string
  apiVersion?: 1 | 2
  activation?: 'startup' | 'panel'
  suspendAfter?:number
  locale?: { name?: string; title?: string; description?: string }
  permissions?: PluginPermissions
  panel?: PluginPanelDef
  entry?: string
}

export interface MarketItem {
  id:string
  name:string
  version:string
  author:string
  description:string
  license:string
  signer:string
  digest:string
}
export interface PackagePreview extends PluginSummary {
  digest: string
  previous?: string
  previousAuthor?:string
  previousPermissions?:PluginPermissions
}
export interface PluginIssue { source: string; reason: 'invalid' | 'duplicate' | 'limit' | 'unsupported' | 'preferences' | 'publisher' | 'signature' }

export interface PluginInfo extends PluginSummary {
  // Only reviewed, single-file packages can be removed by the manager.
  canRollback?:boolean
  packageDigest?:string
  profiles: Profile[]
  commands: PluginCommandDef[]
  themes: ThemeDef[]
  // Opaque identity of the source and executable resources, also binds permission decisions.
  requestId?:string
  builtin?:boolean
  permDecision?:PluginPermDecision
  disabled?:boolean
}

export interface PluginPermissions {
  terminal?:TerminalScope[]
  /** fetch/XHR/WebSocket 可达的 origin 白名单（https 任意主机；http 仅 localhost） */
  connect?: string[]
  /** pick 每次由用户指定单个文本文件。read、write 是独立的全局档位。 */
  fs?: PluginFsScope[]
}

// fs 权限档位：read 涵盖 list/stat/readText/readBase64，write 涵盖
// create/write/mkdir/rename/trash/copy/move。文件管理器类插件需要全盘寻址（跟随终端 cwd），
// 授权粒度是档位而非目录白名单——删除只走回收站（可逆）是对 write 档位的
// 固定收敛，不提供真删
export type PluginFsScope = 'read' | 'write' | 'pick' | 'folder'

// manifest 的面板声明（已校验）
export interface PluginPanelDef {
  /** 面板标题（面板 header 展示，≤40 字符） */
  title: string
  /** 标题图标：相对插件目录的 .svg/.png（≤256KB），经 tmplug:// 静态服务 */
  icon?: string
}

// 权限决策状态：hosts 是当前 manifest 声明（已校验）的列表（弹窗「允许」的
// 授权全集）；granted 是实授权（已授权 ∩ 当前声明，合成 CSP 的口径）；decided
// 表示已存在针对该列表的决策（拒绝也算）。声明列表变更后 decided 回落 false，
// 重新弹框。denied=true 表示用户明确拒绝过（granted 恒空）。fs 与 connect 同
// 一套语义：允许 = 声明全集一次授予（弹窗二选一，无逐项勾选），fsGranted
// 是 fs 侧的实授权（fs gate 的口径）
export interface PluginPermDecision {
  omit?:string[]
  session?:boolean
  hosts: string[]
  granted: string[]
  fs: PluginFsScope[]
  fsGranted: PluginFsScope[]
  decided: boolean
  denied?: boolean
}

// 插件可订阅的应用事件（负载按事件名不同）
export type TmPluginEventName =
  | 'task-completed'
  | 'panel-visibility'
  | 'tab-created'
  | 'tab-closed'
  | 'tab-activated'
  | 'tab-renamed'
  | 'language-changed'
  | 'theme-changed'
  | 'scheme-changed'

export interface TmPluginEvents {
  'task-completed': {id:string;code:number;seconds:number}
  'panel-visibility': {visible:boolean}
  'tab-created': { id: string; profileId?: string }
  'tab-closed': { id: string }
  'tab-activated': { id: string }
  'tab-renamed': { id: string; title: string }
  'language-changed': { language: Language }
  'theme-changed': { theme: ThemeOption }
  'scheme-changed': { schemeId: string }
}

// 运行期注册的面板命令（区别于 manifest 的 PluginCommandDef：动作是函数，
// 只存在于渲染层，永不过 IPC）
export interface TmRuntimeCommandDef {
  id: string
  label: string
  keywords?: string
  hint?: string
  run: () => void | Promise<void>
}

// 状态栏项：插件经 statusbar.setItem 放置的展示内容
export interface TmStatusItem {
  text: string
  color?: string
  tooltip?: string
  onClick?: () => void
}

// 状态栏渲染条目（pluginHost 生成、App 消费；onClick 回调留在渲染层注册表内）
export interface TmStatusbarEntry {
  key: string // `${pluginId}:${itemId}`，兼作 e2e data-key
  pluginId: string
  pluginName: string
  text: string
  color?: string
  tooltip?: string
  /** 有 onClick 回调的项才呈可点击样式 */
  clickable?: boolean
}

// ── 插件 fs API 的结果形状（主进程 pluginFs.ts 产出、帧内消费）──
// 全部字段主进程侧清洗防御后下发：路径绝对、大小/条数上限截断并标记。

export type FsEntryKind = 'dir' | 'file' | 'symlink' | 'other'

export interface FsEntry {
  name: string
  kind: FsEntryKind
  /** 字节数（目录为 0；symlink 为链接本身大小） */
  size: number
  /** 修改时间（epoch ms） */
  mtime: number
}

export interface FsListResult {
  path: string
  entries: FsEntry[]
  /** 单目录条数上限（20000）截断时为 true——大目录应提示用户改用过滤 */
  truncated: boolean
}

export interface FsStat {
  path: string
  kind: FsEntryKind
  size: number
  mtime: number
  /** symlink 的指向（readlink 原文，不解析） */
  target?: string
}

export interface FsTextResult {
  text: string
  size: number
  truncated: boolean
}

export interface FsBlobResult {
  /** base64（无 data: 前缀，帧内自行拼 MIME） */
  data: string
  size: number
  truncated: boolean
}

export interface FsFindItem {
  /** 相对 root 的路径（无 ./ 前缀；分隔 /） */
  rel: string
  kind: FsEntryKind
  size: number
  mtime: number
}

export interface FsFindResult {
  root: string
  items: FsFindItem[]
  /** 触达条数/结果数上限（深度 ≤6 · 遍历 ≤50000 · 结果 ≤200）截断为 true */
  truncated: boolean
}

/** fs 通道的 IPC 形状（永不 reject，错误在 ok:false 里） */
export type FsCallShape<T = unknown> = { ok: true; value: T } | { ok: false; error: string }

/** HostSnapshot.panels 条目：面板 header 切换器的展示数据 */
export interface TmPanelEntry {
  locale?:PluginSummary['locale']
  builtin?: boolean
  pluginId: string
  /** 插件名（fallback 展示） */
  name: string
  /** manifest panel.title */
  title: string
  /** manifest panel.icon（渲染为 tmplug://<id>/<icon>） */
  icon?: string
}

// termManager.init(pluginId) 返回的命名空间化 API：全部注册物自动归属该插件，
// 卸载（插件目录被删）时一并摘除。Tier 2 隔离宿主下 API 经 postMessage RPC
// 落地，带返回值的方法（registerCommand/registerTheme/tabs.list/tabs.active）
// 为 Promise 形态；事件/数据订阅的取消函数在插件帧内本地生效
export interface GitSnapshot {status:string;history:string;diff:string}
export interface GitWorkbenchSnapshot extends GitSnapshot {
  root?: string
  changes?: { code: string; path: string; from?: string }[]
}
export interface SystemSnapshot {cores:number;idle:number;ticks:number;free:number;total:number;diskFree:number;diskTotal:number;load:number[];uptime:number}
// The main process shares these definitions without loading lib.dom.
type TmPanelElement = typeof globalThis extends { HTMLElement: { prototype: infer E } } ? E : never
export interface TmScopedApi {
  insights:{git():Promise<GitSnapshot>;system():Promise<SystemSnapshot>}
  workspace:{active():Promise<{id:string;cwd?:string}|undefined>}
  editor:{selection():Promise<string>}
  storage:TmStorage
  settings:TmStorage
  notifications:{show(text:string):Promise<boolean>}
  i18n:{text(zh:string,en:string):Promise<string>}
  commands:{execute(id:string):Promise<boolean>}
  version: '1' | '2'
  info: { id: string; name: string; version?: string }
  registerCommand(def: TmRuntimeCommandDef): Promise<boolean>
  unregisterCommand(id: string): void
  /** theme.id 为插件内局部 id，实际注册为「pluginId/id」；格式非法 resolve false */
  registerTheme(theme: ThemeFile & { id: string }): Promise<boolean>
  unregisterTheme(id: string): void
  on<K extends keyof TmPluginEvents>(event: K, cb: (payload: TmPluginEvents[K]) => void): () => void
  tabs: {
    list(): Promise<TermInfo[]>
    active(): Promise<string | undefined>
    activate(id: string): void
    create(profileId?: string, cwd?: string): Promise<TermInfo | undefined>
  }
  ui: {
    setTheme(mode: ThemeOption): void
    setScheme(id: string): void
    toggleSidebar(): void
    openSettings(): void
    /** 当前配色方案的关键 CSS 变量色值（17 个 ui 键 → 颜色串）：面板类插件
     *  自绘 UI 的主题适配数据源，scheme-changed 事件后重拉 */
    language(): Promise<Language>
    colors(): Promise<Partial<Record<string, string>>>
  }
  terminals: {
    /** 帧启动时的已授权范围，仅供界面提示。 */
    has(scope: TerminalScope): boolean
    /** 订阅某标签的实时输出流（不含历史回放）；返回取消函数 */
    subscribe(id: string, cb: (data: string, dropped:number) => void): () => void
    /** 向指定标签注入输入（直达 tmux，不经广播扇出） */
    write(id: string, data: string): void
    writeChecked(id: string, data: string): Promise<boolean>
    /** 标签活动 pane 的当前工作目录（tmux pane_current_path）；标签不存在
     *  或后端查询失败 resolve undefined（文件面板「跟随终端」的数据源） */
    cwd(id: string): Promise<string | undefined>
  }
  fs: {
    /** 列目录（目录优先排序在插件侧做，这里只给原始 stat 数据） */
    list(path: string): Promise<FsListResult>
    stat(path: string): Promise<FsStat>
    /** 读文本（≤2MB 截断；前 8KB 含 NUL 判二进制拒绝） */
    readText(path: string): Promise<FsTextResult>
    /** 仅显示中的面板可请求。用户取消时返回 null，不提供绝对路径。 */
    pickText(): Promise<{ name: string; text: string } | null>
    /** 返回所选目录的直接文件名，令牌只在当前授权与会话中有效。 */
    pickFolder(): Promise<{ name:string; token:string; files:string[]; truncated:boolean } | null>
    readFolderText(token:string, name:string): Promise<string>
    /** 读二进制为 base64（≤8MB 截断；图片预览用） */
    readBase64(path: string): Promise<FsBlobResult>
    /** 排他创建空文件，已有同名目录项时拒绝 */
    create(path: string): Promise<void>
    /** 覆盖/新建文件（内容 ≤1MB；父目录必须已存在） */
    write(path: string, content: string): Promise<void>
    /** 建目录（递归） */
    mkdir(path: string): Promise<void>
    /** 改名/移动（目标已存在即拒绝，防覆盖） */
    rename(from: string, to: string): Promise<void>
    /** 移入系统回收站（唯一的删除通路，不提供真删） */
    trash(path: string): Promise<void>
    /** 复制文件或目录树（目标已存在时默认拒绝，overwrite 才覆盖；总量
     *  ≤2GiB / ≤20000 项；目标不得位于源内部——防自递归） */
    copy(src: string, dst: string, opts?: { overwrite?: boolean }): Promise<void>
    /** 移动（同盘 rename 原子完成；跨盘复制后删源——删源只在「移动」语义
     *  内部发生，不构成对外暴露的真删通路） */
    move(src: string, dst: string, opts?: { overwrite?: boolean }): Promise<void>
    /** 递归按名找（大小写不敏感子序列匹配 basename；深度 ≤6、遍历 ≤50000、
     *  结果 ≤200，超限 truncated 标记） */
    find(root: string, pattern: string): Promise<FsFindResult>
  }
  panel: {
    useTheme():void
    copyText(text: string): boolean
    useKit(render: () => void): {
      t(zh: string, en: string): string
      el(tag: string, cls?: string, text?: string): TmPanelElement
      copy(text: string): boolean
      feedback(text: string): void
    }
    /** 请求宿主收起面板并归还终端焦点（帧内 Esc 语义；非面板插件调用为空操作） */
    close(): void
  }
  statusbar: {
    /** item 传 null 删除该项 */
    setItem(itemId: string, item: TmStatusItem | null): void
  }
}

// 插件脚本可见的全局对象（module 脚本直接读全局名 termManager）
export interface TmStorage {
  get<T=unknown>(key:string):T|undefined
  set(key:string,value:unknown):void
  remove(key:string):void
}
export interface TermManagerGlobal {
  version: '1'|'2'
  init(pluginId: string): TmScopedApi
}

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

// contextBridge 公开接口。两端共用同一份签名。
export interface StartupState {
  firstTab?: TermInfo
  firstTabError?: string
  language: Language
  settings: AppSettings
  profiles: Profile[]
  themes: ThemeDef[]
  plugins: PluginInfo[]
}

export interface Api {
  startup(): Promise<StartupState>
  listProfiles(): Promise<Profile[]>
  getLanguage(): Promise<Language>
  onLanguage(callback: (language: Language) => void): () => void
  getSettings(): Promise<AppSettings>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  listFonts(): Promise<string[]>
  listThemes(): Promise<ThemeDef[]>
  listPlugins(): Promise<PluginInfo[]>
  pluginInsight(id:string,request:string,pane:string,kind:'git'|'system'):Promise<GitWorkbenchSnapshot|SystemSnapshot>
  pluginIssues():Promise<PluginIssue[]>
  marketLoad(source:string):Promise<MarketItem[]>
  marketPreview(id:string,digest:string):Promise<PackagePreview>
  pluginCatalog():Promise<{samples:(PackagePreview & {license:string})[],safe:boolean}>
  previewPlugin(example?:boolean|string):Promise<PackagePreview|null>
  reviewPrevious(id:string,digest:string):Promise<PackagePreview>
  installPlugin(digest:string):Promise<void>
  removePlugin(id:string,digest:string):Promise<void>
  // Tier 2 权限批准落盘（allow=false 表示拒绝；允许 = 主进程侧声明全集）
  grantPluginPermission(id: string, requestId: string, allow: boolean, choice?:PluginChoice): Promise<boolean>
  // 插件 fs 通道（透传给主进程 pluginFs gate）：{ok,value}|{ok,error} 永不 reject
  pluginFsCall(
    pluginId: string,
    op: string,
    args: unknown[]
  ): Promise<FsCallShape>
  // 标签活动 pane 的当前工作目录（插件 terminals.cwd 的数据源）
  visiblePanes(ids: string[]): void
  memoryIsLow(): Promise<boolean>
  paneIndex(compact?: boolean): Promise<PaneSummary[]>
  projectInfo(id: string, git: boolean): Promise<{ cwd: string; root?: string; branch?: string }>
  transferPane(from: string, to?: string): Promise<{ id: string; dest: string; created?: TermInfo; removed?: string }>
  swapPanes(from: string, to: string): Promise<void>
  arrangePanes(id: string, layout: 'tiled' | 'even-horizontal' | 'even-vertical' | 'main-vertical' | 'main-horizontal' | 'undo'): Promise<void>
  snooze(id: string): void
  resources(): Promise<ResourceRow[]>
  protectPane(id: string, value: boolean): Promise<void>
  saveText(kind: 'keys' | 'log', text: string): Promise<boolean>
  exportWorkspace(json: string): Promise<boolean>
  checkWorkspace(profiles: string[], directories: string[], localOnly?: boolean): Promise<{ unavailable: string[]; paths: (string | null)[] }>
  backgroundRows(id: string): Promise<string[]>
  taskComplete(code: number, seconds: number): void
  onTask(cb: (id: string, status: CommandStatus, completed: boolean) => void): () => void
  restoreLayout(tabId: string, layout: string): Promise<void>
  restoreSize(width: number, height: number): void
  diagnostics(): Promise<string>
  resolveFileLink(id: string, raw: string): Promise<string | undefined>
  termCwd(id: string): Promise<string | undefined>
  // 管理 UI：禁用开关（禁用 = 贡献清空 + 代码帧拆除，plugin-state.json 持久化）
  setPluginEnabled(id: string, enabled: boolean): Promise<void>
  // 管理 UI：清除权限决策（「重新询问」），下次扫描重新弹批准框
  revokePluginPermission(id: string, requestId: string): Promise<void>
  resetPluginPermission(id: string): Promise<void>
  // 管理 UI：在文件管理器打开插件根目录，返回 {path, error?}
  openPluginsDir(): Promise<{ path: string; error?: string }>
  // 管理 UI：插件根目录路径（纯查询，无副作用）
  pluginsDirPath(): Promise<string>
  createTerm(profileId: string, cwd?: string): Promise<TermInfo>
  // AI Agent 列表（每次调用主进程重探）：右键子菜单/设置页数据源
  listAgents(): Promise<AgentEntry[]>
  // 新标签启动 agent：cwd 取 dir（外部指名）或 fromTermId 所在 pane 的当前目录。
  // 只传 id，命令体由主进程注册表解析（term:create 同一安全约定）
  launchAgent(agentId: string, opts?: { dir?: string; fromTermId?: string }): Promise<TermInfo>
  restoreSession(defaultProfile?: string): Promise<SessionStart>
  replayTerm(id: string): Promise<string>
  syncSession(payload: SessionUiSync): void
  quitAll(): void
  // 前台标签是否符合移到后台（有程序在跑，或 shell 还有活子进程）
  paneBusy(id: string): Promise<boolean>
  canInsert(id: string): Promise<boolean>
  onConnection(cb: (state: string) => void): () => void
  retryConnection(): void
  onRepaint(cb: (id: string, text: string) => void): () => void
  tabBusy(id: string): Promise<boolean>
  parkTab(id: string): Promise<boolean>
  listBackground(resources?: boolean): Promise<BackgroundTerm[]>
  unpark(id: string): Promise<UnparkedTab | null>
  unparkAll(): Promise<UnparkedTab[]>
  killBackground(id: string): Promise<void>
  // 启动询问选「暂不恢复」：清掉标记，以后启动不再问
  dismissRestorePrompt(): Promise<void>
  // 关程序对话框。idle 返回被关掉的空闲标签 id；all/park 会退出进程
  quitChoice(choice: 'all' | 'park' | 'idle' | 'cancel'): Promise<string[]>
  onPanelShortcut(chords: string[], cb: (chord:string)=>void): () => void
  onQuitPrompt(cb: () => void): () => void
  onOpenDir(cb: (req: OpenDirRequest) => void): () => void
  write(id: string, data: string | Uint8Array): void
  resize(id: string, cols: number, rows: number): void
  kill(id: string): void
  // 分屏：在 fromId pane 旁分出新 pane（同 tab 的 profile），返回新 pane 的 termId
  namePane(id: string, name: string): void
  splitPane(tabId: string, fromId: string, dir: SplitDir, cwd?: string, profileId?: string): Promise<string>
  // 把手拖拽落点：pane 级尺寸（resize-pane，window 总尺寸不变）
  resizePane(id: string, cols: number, rows: number): void
  // 同步 tmux 侧 active pane（点击/键盘导航后）
  selectPane(id: string): void
  // 窗格放大/还原（resize-pane -Z 的 toggle 语义）
  zoomPane(id: string): void
  // 关闭单个 pane（window 里只剩它时降级为关标签）
  killPane(id: string): void
  // pane 布局权威推送（%layout-change → list-panes 对账后的几何清单）
  onPanes(cb: (tabId: string, panes: PaneGeom[]) => void): () => void
  writeClipboard(text: string): void
  readClipboard(source?: 'selection'): Promise<string>
  // 文件拖入终端：File[] → 绝对路径数组（preload webUtils 通道，无拖拽
  // 元数据的合成 File 得空串）
  pathForFiles(files: File[]): string[]
  // 终端里点击的链接交给系统浏览器（主进程 http/https 白名单）
  openExternal(url: string): void
  parsed(id: string, token: number): void
  onData(cb: (id: string, data: string, token?: number) => void): () => void
  onExit(cb: (id: string, code: number) => void): () => void
}
