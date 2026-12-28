import type { Profile, TermInfo, SplitDir, PaneGeom } from './terminal'
import type { ThemeDef } from './themes'
import type {
  PluginChoice,
  MarketItem,
  PackagePreview,
  PluginIssue,
  PluginInfo,
  FsCallShape,
  GitWorkbenchSnapshot,
  SystemSnapshot
} from './plugins'
import type { AgentEntry, OpenDirRequest, AppSettings, RecoveryState, HealthSnapshot } from './settings'
import type {
  PaneSummary,
  CommandStatus,
  ResourceRow,
  BackgroundTerm,
  UnparkedTab,
  SessionStart,
  SessionUiSync
} from './session'
import type { Language } from '../i18n'

// contextBridge 公开接口。两端共用同一份签名。
export interface StartupState {
  gpuOff?: boolean
  configWarning?: boolean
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
  health(): Promise<HealthSnapshot>
  recoveryState(): Promise<RecoveryState>
  checkpoint(): Promise<number>
  queueSafeStart(value: boolean): Promise<boolean>
  setSettings(patch: Partial<AppSettings>): Promise<AppSettings>
  listFonts(): Promise<string[]>
  listThemes(): Promise<ThemeDef[]>
  listPlugins(): Promise<PluginInfo[]>
  pluginInsight(
    id: string,
    request: string,
    pane: string,
    kind: 'git' | 'system'
  ): Promise<GitWorkbenchSnapshot | SystemSnapshot>
  pluginIssues(): Promise<PluginIssue[]>
  marketLoad(source: string): Promise<MarketItem[]>
  marketPreview(id: string, digest: string): Promise<PackagePreview>
  pluginCatalog(): Promise<{ samples: (PackagePreview & { license: string })[]; safe: boolean }>
  previewPlugin(example?: boolean | string): Promise<PackagePreview | null>
  reviewPrevious(id: string, digest: string): Promise<PackagePreview>
  installPlugin(digest: string): Promise<void>
  removePlugin(id: string, digest: string): Promise<void>
  // Tier 2 权限批准落盘（allow=false 表示拒绝；允许 = 主进程侧声明全集）
  grantPluginPermission(
    id: string,
    requestId: string,
    allow: boolean,
    choice?: PluginChoice
  ): Promise<boolean>
  // 插件 fs 通道（透传给主进程 pluginFs gate）：{ok,value}|{ok,error} 永不 reject
  pluginFsCall(pluginId: string, op: string, args: unknown[]): Promise<FsCallShape>
  // 标签活动 pane 的当前工作目录（插件 terminals.cwd 的数据源）
  visiblePanes(ids: string[]): void
  memoryIsLow(): Promise<boolean>
  paneIndex(compact?: boolean): Promise<PaneSummary[]>
  projectInfo(id: string, git: boolean): Promise<{ cwd: string; root?: string; branch?: string }>
  transferPane(
    from: string,
    to?: string
  ): Promise<{ id: string; dest: string; created?: TermInfo; removed?: string }>
  swapPanes(from: string, to: string): Promise<void>
  arrangePanes(
    id: string,
    layout: 'tiled' | 'even-horizontal' | 'even-vertical' | 'main-vertical' | 'main-horizontal' | 'undo'
  ): Promise<void>
  snooze(id: string): void
  resources(): Promise<ResourceRow[]>
  protectPane(id: string, value: boolean): Promise<void>
  saveText(kind: 'keys' | 'log', text: string): Promise<boolean>
  exportWorkspace(json: string): Promise<boolean>
  checkWorkspace(
    profiles: string[],
    directories: string[],
    localOnly?: boolean
  ): Promise<{ unavailable: string[]; paths: (string | null)[] }>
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
  onPanelShortcut(chords: string[], cb: (chord: string) => void): () => void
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
