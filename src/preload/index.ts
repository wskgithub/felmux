import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Language } from '../shared/i18n'
import type {
  AgentEntry,
  Api,
  CommandStatus,
  FsCallShape,
  AppSettings,
  OpenDirRequest,
  PaneGeom,
  PaneSummary,
  PluginInfo,PluginChoice,
  Profile,
  BackgroundTerm,
  SessionStart,
  SessionUiSync,
  SplitDir,
  TermInfo,
  ThemeDef,
  UnparkedTab
} from '../shared/types'

export type { RestoredSession, SessionUiSync } from '../shared/types'

// Fetch the initial state while Chromium loads the renderer bundle. Release
// the preload copy as soon as the renderer consumes it.
let boot: ReturnType<Api['startup']> | undefined = ipcRenderer.invoke('app:startup')
const api = {
  startup: () => {
    const state = boot ?? ipcRenderer.invoke('app:startup')
    boot = undefined
    return state
  },
  listProfiles: (): Promise<Profile[]> => ipcRenderer.invoke('profiles:list'),
  getLanguage: (): Promise<Language> => ipcRenderer.invoke('settings:language'),
  onLanguage: (callback: (language: Language) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, language: Language) => callback(language)
    ipcRenderer.on('language:changed', listener)
    return () => { ipcRenderer.removeListener('language:changed', listener) }
  },
  health: () => ipcRenderer.invoke('app:health'),
  recoveryState:()=>ipcRenderer.invoke('settings:recovery'),
  checkpoint:()=>ipcRenderer.invoke('settings:checkpoint'),
  queueSafeStart:(value:boolean)=>ipcRenderer.invoke('settings:safe-start',value),
  getSettings: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
  setSettings: (patch: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('settings:set', patch),
  listFonts: (): Promise<string[]> => ipcRenderer.invoke('settings:fonts'),
  listThemes: (): Promise<ThemeDef[]> => ipcRenderer.invoke('themes:list'),
  pluginInsight:(id:string,request:string,pane:string,kind:'git'|'system')=>ipcRenderer.invoke('plugins:insight',id,request,pane,kind),
  pluginIssues:()=>ipcRenderer.invoke('plugins:issues'),
  marketLoad:(source)=>ipcRenderer.invoke('plugins:market',source),
  marketPreview:(id,digest)=>ipcRenderer.invoke('plugins:download',id,digest),
  pluginCatalog:()=>ipcRenderer.invoke('plugins:catalog'),
  previewPlugin:(example?:boolean|string)=>ipcRenderer.invoke('plugins:preview',example),
  reviewPrevious:(id:string,digest:string)=>ipcRenderer.invoke('plugins:previous',id,digest),
  installPlugin:(digest:string)=>ipcRenderer.invoke('plugins:install',digest),
  removePlugin:(id:string,digest:string)=>ipcRenderer.invoke('plugins:remove',id,digest),
  listPlugins: (): Promise<PluginInfo[]> => ipcRenderer.invoke('plugins:list'),
  // Tier 2 权限批准：allow=false 拒绝（connect/fs 两维全空）；允许 = 主进程侧
  // 当前声明全集一次授予（声明以注册表为准，渲染层不回传列表）。落盘后由
  // 渲染层重挂插件 iframe（新合成页的 CSP 才含授权）
  grantPluginPermission: (id: string, requestId: string, allow: boolean,choice?:PluginChoice): Promise<boolean> =>
    ipcRenderer.invoke('plugins:grant-perm', id, requestId, allow,choice),
  // 插件 fs 通道：渲染层只透传「插件 id + 操作名 + 参数」，权限 gate 与防御
  // 全在主进程 pluginFs（见其文件头）。返回 {ok,value}|{ok,error}，永不 reject
  pluginFsCall: (
    pluginId: string,
    op: string,
    args: unknown[]
  ): Promise<FsCallShape> =>
    ipcRenderer.invoke('plugins:fs-call', pluginId, op, args),
  // 标签活动 pane 的当前工作目录（插件 terminals.cwd 的数据源）
  visiblePanes: (ids: string[]) => ipcRenderer.send('term:visible', ids),
  memoryIsLow: (): Promise<boolean> => ipcRenderer.invoke('system:low-memory'),
  paneIndex: (compact?: boolean): Promise<PaneSummary[]> => ipcRenderer.invoke('pane:index', compact),
  projectInfo: (id: string, git: boolean) => ipcRenderer.invoke('pane:project', id, git),
  transferPane: (from: string, to?: string) => ipcRenderer.invoke('pane:transfer', from, to),
  swapPanes: (from: string, to: string) => ipcRenderer.invoke('pane:swap', from, to),
  arrangePanes: (id: string, layout: string) => ipcRenderer.invoke('pane:arrange', id, layout),
  snooze: (id: string) => ipcRenderer.send('pane:snooze', id),
  resources: () => ipcRenderer.invoke('pane:resources'),
  protectPane: (id: string, value: boolean) => ipcRenderer.invoke('pane:protect', id, value),
  saveText: (kind: string, text: string) => ipcRenderer.invoke('text:save', kind, text),
  exportWorkspace: (json: string) => ipcRenderer.invoke('workspace:export', json),
  checkWorkspace: (profiles: string[], directories: string[], localOnly?: boolean) =>
    ipcRenderer.invoke('workspace:check', profiles, directories, localOnly),
  backgroundRows: (id: string): Promise<string[]> => ipcRenderer.invoke('background:rows', id),
  taskComplete: (code: number, seconds: number) => ipcRenderer.send('task:complete', code, seconds),
  onTask: (cb: (id: string, status: CommandStatus, completed: boolean) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string, status: CommandStatus, completed: boolean) =>
      cb(id, status, completed)
    ipcRenderer.on('term:task', handler)
    return () => ipcRenderer.removeListener('term:task', handler)
  },
  restoreLayout: (id: string, layout: string): Promise<void> => ipcRenderer.invoke('pane:layout', id, layout),
  restoreSize: (w: number, h: number) => ipcRenderer.send('app:size', w, h),
  diagnostics: (): Promise<string> => ipcRenderer.invoke('app:diagnostics'),
  resolveFileLink: (id: string, raw: string) => ipcRenderer.invoke('term:resolve-file-link', id, raw),
  termCwd: (id: string): Promise<string | undefined> => ipcRenderer.invoke('term:cwd', id),
  // 管理 UI：禁用开关（禁用 = 贡献清空 + 代码帧拆除，plugin-state.json 持久化）
  setPluginEnabled: (id: string, enabled: boolean): Promise<void> =>
    ipcRenderer.invoke('plugins:set-enabled', id, enabled),
  // 管理 UI：清除权限决策（「重新询问」），下次扫描重新弹批准框
  revokePluginPermission: (id: string, requestId: string): Promise<void> =>
    ipcRenderer.invoke('plugins:revoke', id, requestId),
  resetPluginPermission: (id: string): Promise<void> =>
    ipcRenderer.invoke('plugins:reset-perm', id),
  // 管理 UI：在文件管理器打开插件根目录，返回 {path, error?}
  openPluginsDir: (): Promise<{ path: string; error?: string }> =>
    ipcRenderer.invoke('plugins:open-dir'),
  // 管理 UI：插件根目录路径（纯查询，无副作用）
  pluginsDirPath: (): Promise<string> => ipcRenderer.invoke('plugins:dir-path'),
  createTerm: (profileId: string, cwd?: string): Promise<TermInfo> =>
    ipcRenderer.invoke('term:create', profileId, cwd),
  // AI Agent 列表（每次调用主进程重探）：右键子菜单/设置页数据源
  listAgents: (): Promise<AgentEntry[]> => ipcRenderer.invoke('agents:list'),
  // 新标签启动 agent：cwd 取 dir（外部指名）或 fromTermId 所在 pane 的当前目录。
  // 只传 id，命令体由主进程注册表解析（term:create 同一安全约定）
  launchAgent: (
    agentId: string,
    opts?: { dir?: string; fromTermId?: string }
  ): Promise<TermInfo> => ipcRenderer.invoke('agent:launch', agentId, opts),
  restoreSession: (defaultProfile?: string): Promise<SessionStart> =>
    ipcRenderer.invoke('session:restore', defaultProfile),
  replayTerm: (id: string): Promise<string> => ipcRenderer.invoke('session:replay', id),
  syncSession: (payload: SessionUiSync): void => ipcRenderer.send('session:sync', payload),
  quitAll: (): void => ipcRenderer.send('session:quit-all'),
  paneBusy: (id: string): Promise<boolean> => ipcRenderer.invoke('session:pane-busy', id),
  canInsert: (id: string): Promise<boolean> => ipcRenderer.invoke('pane:can-insert', id),
  retryConnection: () => ipcRenderer.send('session:retry'),
  onConnection: (cb: (state: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, state: string) => cb(state)
    ipcRenderer.on('term:connection', handler)
    return () => ipcRenderer.removeListener('term:connection', handler)
  },
  onRepaint: (cb: (id: string, text: string) => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string, text: string) => cb(id, text)
    ipcRenderer.on('term:repaint', handler)
    return () => ipcRenderer.removeListener('term:repaint', handler)
  },
  tabBusy: (id: string): Promise<boolean> => ipcRenderer.invoke('session:tab-busy', id),
  parkTab: (id: string): Promise<boolean> => ipcRenderer.invoke('session:park', id),
  listBackground: (resources?: boolean): Promise<BackgroundTerm[]> => ipcRenderer.invoke('session:background', resources),
  unpark: (id: string): Promise<UnparkedTab | null> => ipcRenderer.invoke('session:unpark', id),
  unparkAll: (): Promise<UnparkedTab[]> => ipcRenderer.invoke('session:unpark-all'),
  killBackground: (id: string): Promise<void> => ipcRenderer.invoke('session:kill-background', id),
  dismissRestorePrompt: (): Promise<void> => ipcRenderer.invoke('session:dismiss-prompt'),
  quitChoice: (choice: 'all' | 'park' | 'idle' | 'cancel'): Promise<string[]> =>
    ipcRenderer.invoke('session:quit-choice', choice),
  onPanelShortcut:(chords,cb)=>{
    const listener=(_event:Electron.IpcRendererEvent,chord:string)=>cb(chord)
    ipcRenderer.on('plugins:panel-shortcut',listener)
    ipcRenderer.send('plugins:panel-keys',chords)
    return ()=>{ipcRenderer.removeListener('plugins:panel-shortcut',listener);ipcRenderer.send('plugins:panel-keys',[])}
  },
  onQuitPrompt: (cb: () => void): (() => void) => {
    const handler = (): void => cb()
    ipcRenderer.on('session:quit-prompt', handler)
    return () => ipcRenderer.removeListener('session:quit-prompt', handler)
  },
  onOpenDir: (cb: (req: OpenDirRequest) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, req: OpenDirRequest): void => cb(req)
    ipcRenderer.on('cli:open-dir', handler)
    return () => ipcRenderer.removeListener('cli:open-dir', handler)
  },
  write: (id: string, data: string | Uint8Array): void => ipcRenderer.send('term:input', id, data),
  resize: (id: string, cols: number, rows: number): void =>
    ipcRenderer.send('term:resize', id, cols, rows),
  kill: (id: string): void => ipcRenderer.send('term:kill', id),
  // 分屏：在 fromId pane 旁分出新 pane（同 tab 的 profile），返回新 pane 的 termId
  namePane: (id: string, name: string) => ipcRenderer.send('pane:name', id, name),
  splitPane: (tabId: string, fromId: string, dir: SplitDir, cwd?: string, profileId?: string): Promise<string> =>
    ipcRenderer.invoke('pane:split', tabId, fromId, dir, cwd, profileId),
  // 把手拖拽落点：pane 级尺寸（resize-pane，window 总尺寸不变）
  resizePane: (id: string, cols: number, rows: number): void =>
    ipcRenderer.send('pane:resize', id, cols, rows),
  // 同步 tmux 侧 active pane（点击/键盘导航后）
  selectPane: (id: string): void => ipcRenderer.send('pane:select', id),
  // 窗格放大/还原（resize-pane -Z 的 toggle 语义）
  zoomPane: (id: string): void => ipcRenderer.send('pane:zoom', id),
  // 关闭单个 pane（window 里只剩它时降级为关标签）
  killPane: (id: string): void => ipcRenderer.send('pane:kill', id),
  // pane 布局权威推送（%layout-change → list-panes 对账后的几何清单）
  onPanes: (cb: (tabId: string, panes: PaneGeom[]) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, tabId: string, panes: PaneGeom[]): void =>
      cb(tabId, panes)
    ipcRenderer.on('term:panes', handler)
    return () => ipcRenderer.removeListener('term:panes', handler)
  },
  writeClipboard: (text: string): void => ipcRenderer.send('clipboard:write', text),
  readClipboard: (source?: 'selection'): Promise<string> => ipcRenderer.invoke('clipboard:read', source),
  // 文件拖入终端取绝对路径：Electron 32 起 File.path 已移除，渲染层唯一合法
  // 通道是 webUtils.getPathForFile（须在 preload 调用，File 对象可跨桥传入）。
  // 拖拽元数据缺失的合成 File 返回空串（由调用方过滤）
  pathForFiles: (files: File[]): string[] => files.map((f) => webUtils.getPathForFile(f)),
  // 终端里点击的链接交给系统浏览器（主进程 http/https 白名单，file:// 等拒绝）
  openExternal: (url: string): void => ipcRenderer.send('shell:openExternal', url),
  parsed: (id: string, token: number) => ipcRenderer.send('term:parsed', id, token),
  onData: (cb: (id: string, data: string, token?: number) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string, data: string, token?: number): void => cb(id, data, token)
    ipcRenderer.on('term:data', handler)
    return () => ipcRenderer.removeListener('term:data', handler)
  },
  onExit: (cb: (id: string, code: number) => void): (() => void) => {
    const handler = (_e: Electron.IpcRendererEvent, id: string, code: number): void => cb(id, code)
    ipcRenderer.on('term:exit', handler)
    return () => ipcRenderer.removeListener('term:exit', handler)
  }
} satisfies Api

export type { Api } from '../shared/types'

contextBridge.exposeInMainWorld('api', api)
