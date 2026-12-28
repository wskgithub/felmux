import type { Profile, TermInfo } from './terminal'
import type { ThemeOption, ThemeFile, ThemeDef } from './themes'
import type { Language } from '../i18n'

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
export interface PluginChoice {
  omit: string[]
  session: boolean
}
export type TerminalScope = 'git' | 'system' | 'selection' | 'tasks' | 'tabs' | 'output' | 'input' | 'create'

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
  suspendAfter?: number
  locale?: { name?: string; title?: string; description?: string }
  permissions?: PluginPermissions
  panel?: PluginPanelDef
  entry?: string
}

export interface MarketItem {
  id: string
  name: string
  version: string
  author: string
  description: string
  license: string
  signer: string
  digest: string
}
export interface PackagePreview extends PluginSummary {
  digest: string
  previous?: string
  previousAuthor?: string
  previousPermissions?: PluginPermissions
}
export interface PluginIssue {
  source: string
  reason: 'invalid' | 'duplicate' | 'limit' | 'unsupported' | 'preferences' | 'publisher' | 'signature'
}

export interface PluginInfo extends PluginSummary {
  // Only reviewed, single-file packages can be removed by the manager.
  canRollback?: boolean
  packageDigest?: string
  profiles: Profile[]
  commands: PluginCommandDef[]
  themes: ThemeDef[]
  // Opaque identity of the source and executable resources, also binds permission decisions.
  requestId?: string
  builtin?: boolean
  permDecision?: PluginPermDecision
  disabled?: boolean
}

export interface PluginPermissions {
  terminal?: TerminalScope[]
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
  omit?: string[]
  session?: boolean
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
  'task-completed': { id: string; code: number; seconds: number }
  'panel-visibility': { visible: boolean }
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
  locale?: PluginSummary['locale']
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
export interface GitSnapshot {
  status: string
  history: string
  diff: string
}
export interface GitWorkbenchSnapshot extends GitSnapshot {
  root?: string
  changes?: { code: string; path: string; from?: string }[]
}
export interface SystemSnapshot {
  cores: number
  idle: number
  ticks: number
  free: number
  total: number
  diskFree: number
  diskTotal: number
  load: number[]
  uptime: number
}
// The main process shares these definitions without loading lib.dom.
type TmPanelElement = typeof globalThis extends { HTMLElement: { prototype: infer E } } ? E : never
export interface TmScopedApi {
  insights: { git(): Promise<GitSnapshot>; system(): Promise<SystemSnapshot> }
  workspace: { active(): Promise<{ id: string; cwd?: string } | undefined> }
  editor: { selection(): Promise<string> }
  storage: TmStorage
  settings: TmStorage
  notifications: { show(text: string): Promise<boolean> }
  i18n: { text(zh: string, en: string): Promise<string> }
  commands: { execute(id: string): Promise<boolean> }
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
    subscribe(id: string, cb: (data: string, dropped: number) => void): () => void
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
    pickFolder(): Promise<{ name: string; token: string; files: string[]; truncated: boolean } | null>
    readFolderText(token: string, name: string): Promise<string>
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
    useTheme(): void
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
  get<T = unknown>(key: string): T | undefined
  set(key: string, value: unknown): void
  remove(key: string): void
}
export interface TermManagerGlobal {
  version: '1' | '2'
  init(pluginId: string): TmScopedApi
}
