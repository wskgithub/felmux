import { prepareGraphemes, selectUnicode } from '../terminal/unicode'
import { useGpuPanes } from '../terminal/gpuPanes'
import { terminalWrites } from '../terminal/terminalWrites'
import { tr, type Language } from '../../../shared/i18n'
import { hasOutputMarker, transcript } from '../terminal/transcript'
import { useAutoSnapshot } from '../workspaces/useAutoSnapshot'
import { useTerminalReading } from '../terminal/useTerminalReading'
import { Resources, useIdleTabs } from '../terminal/Resources'
import { GlobalSearch, highlightHit, type Hit } from '../search/GlobalSearch'
import { capture, type Workspace, type WindowState } from '../workspaces/workspaceData'
import { attachStatus, commandLines, detachStatus, markOutput, observeProcesses } from '../terminal/TaskStatus'
import { PastePrompt, deliver, type Paste } from '../ui/PastePrompt'
import { activeDialog, ShortcutContext, useShortcuts, type Tool } from '../commands/useShortcuts'
import type { ClosedTab } from '../tabs/TabPicker'
import { enableHistory } from '../commands/history'
import { TerminalStatus } from '../terminal/TerminalStatus'
import { combo } from '../../../shared/shortcuts'
import { activePane, inputTargets } from '../panes/panes'
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { Terminal } from '@xterm/xterm'
import { SearchAddon } from '@xterm/addon-search'
import {
  api,
  nextGroupColor,
  nextGroupName,
  type AgentEntry,
  type AppSettings,
  type PaneGeom,
  type PluginInfo,
  type Profile,
  type SplitDir,
  type TabGroup,
  type TermInfo,
  type ThemeDef,
  type UnparkedTab,
} from './api'
import { settingsWriter, type SaveState } from '../../../shared/settingsWriter'
import { TabBar } from '../tabs/TabBar'
import { Sidebar, type SideDropTarget } from '../tabs/Sidebar'
import { PaneLayout } from '../panes/PaneLayout'
import { TermSearch } from '../search/TermSearch'
import type { SettingHit } from '../../../shared/settingIndex'
import { buildCommands, type PaletteCommand } from '../commands/palette'
import type { StartupState } from '../../../shared/types'
import { ContextMenu, CopyIcon, PasteIcon, SplitHIcon, SplitVIcon, MaximizeIcon, XIcon, BotIcon, GearIcon, type MenuEntry } from '../ui/ContextMenu'
import {
  applyUiVars,
  pickScheme,
  rememberSchemeVars,
  rememberTheme,
  resolveDark,
  subscribeScheme,
} from './theme'
import { THEME_UI_VARS } from '../../../shared/themes'
import { setupE2E } from '../../../../tests/e2e/renderer/driver'

// 拉回前台时守住「固定块在头部连续、同组连续」。固定与分组互斥
function insertTab(ts: TermInfo[], tab: TermInfo): TermInfo[] {
  if (tab.pinned) {
    let anchor = -1
    for (let i = 0; i < ts.length; i++) if (ts[i]!.pinned) anchor = i
    const next = [...ts]
    next.splice(anchor + 1, 0, { ...tab, groupId: undefined })
    return next
  }
  if (tab.groupId) {
    let at = -1
    for (let i = 0; i < ts.length; i++) if (ts[i]!.groupId === tab.groupId) at = i
    if (at < 0) return [...ts, tab]
    const next = [...ts]
    next.splice(at + 1, 0, tab)
    return next
  }
  return [...ts, tab]
}
import { PluginPermissionModal } from '../plugins/PluginPermissionModal'
import { SessionPrompt } from '../session/SessionPrompt'
import {
  dispatchTermData,
  emitTmEvent,
  focusPanelFrame,
  revealInFiles,
  initPluginHost,showPanel,
  loadCodePlugins,
  onHostChange,
  setActivePanel,
  type HostSnapshot,
  type PluginPermPrompt,
} from '../plugins/pluginHost'
import {pluginLabel} from '../../../shared/pluginRuntime'
import { PluginPanel } from '../plugins/PluginPanel'
import { PluginStatusBar } from '../plugins/PluginStatusBar'

// agent 子菜单条目的首字母圆标（monogram）：不引入品牌资产，取显示名首字符
function agentMono(name: string): string {
  return (name.trim()[0] ?? '?').toUpperCase()
}

// 摘出标签并给出插回锚点：原本在组内则锚在原组块末尾之后（原地改组会把同组切成
// 前后两段，破坏「同组连续」不变量），未分组则锚在原位置
function takeTabOut(ts: TermInfo[], id: string): { list: TermInfo[]; tab: TermInfo; insertAt: number } {  const idx = ts.findIndex((t) => t.id === id)
  const tab = ts[idx]
  const list = ts.filter((_, i) => i !== idx)
  let insertAt = idx
  if (tab.groupId) {
    let last = -1
    for (let i = 0; i < list.length; i++) if (list[i].groupId === tab.groupId) last = i
    if (last >= 0) insertAt = last + 1
  }
  return { list, tab, insertAt }
}

const CommandPalette = lazy(() => import('../commands/CommandPalette').then(({ CommandPalette }) => ({ default: CommandPalette })))
const SettingsPage = lazy(async () => {
  const [{ SettingsPage }] = await Promise.all([import('../settings/SettingsPage'), prepareGraphemes()])
  return { default: SettingsPage }
})
const CommandHistory = lazy(() => import('../commands/CommandHistory').then(({ CommandHistory }) => ({ default: CommandHistory })))
const Workspaces = lazy(() => import('../workspaces/Workspaces').then(({ Workspaces }) => ({ default: Workspaces })))
const TabPicker = lazy(() => import('../tabs/TabPicker').then(({ TabPicker }) => ({ default: TabPicker })))
const BackgroundList = lazy(() => import('../session/BackgroundList').then(({ BackgroundList }) => ({ default: BackgroundList })))
// Until a lazy dialog mounts, move focus away from the terminal textarea.
// This also blocks paste and IME commits which need not produce a keydown.
function PendingDialog({ close }: { close: () => void }) {
  const overlay = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => { overlay.current?.focus() }, [])
  return <div ref={overlay} className="perm-overlay utility-overlay" role="status" aria-busy="true"
    tabIndex={-1} onKeyDown={e => { if (e.key === 'Escape') close() }} />
}

const emptyPanes: PaneGeom[] = []
const noGpu = new Set<string>()

// Memoized layouts must still use the latest broadcast, paste and permission state.
function usePaneEvent<A extends unknown[]>(fn: (...args: A) => void) {
  const latest = useRef(fn)
  latest.current = fn
  return useCallback((...args: A) => latest.current(...args), [])
}

export default function App({ language, initial }: { language: Language; initial: StartupState }) {
  useEffect(() => {
    emitTmEvent('language-changed', { language })
  }, [language])
  const [tabs, setTabs] = useState<TermInfo[]>(() => initial.firstTab ? [initial.firstTab] : [])
  const [activeId, setActiveId] = useState(initial.firstTab?.id ?? '')
  // 分屏：tabId → 权威 pane 几何（后端 term:panes 推送，tmux 是唯一权威）；
  // 缺失时 PaneLayout 兜底渲染单 pane 满铺（tabId 即首 pane 的 termId）
  const [paneGeoms, setPaneGeoms] = useState<Record<string, PaneGeom[]>>({})
  // 分屏：tabId → 该 tab 内的活跃 pane termId；无记录 = 首 pane（== tabId）
  const [activePanes, setActivePanes] = useState<Record<string, string>>({})
  // 用户 profiles.json 的条目；插件注入的 profile 在 allProfiles 合并视图里追加
  const [profiles, setProfiles] = useState<Profile[]>(initial.profiles)
  // 声明式插件（面板命令 + 主题包 + profile 注入体），plugins:list 每次调用都重扫
  const [pluginInfos, setPluginInfos] = useState<PluginInfo[]>(initial.plugins)
  // themes 目录的配色方案（不含内建/插件包），themes:list 每次调用都重扫。
  const [themeList, setThemeList] = useState<ThemeDef[]>(initial.themes)
  const [{settings, draft, saveState}, setPreferences] = useState({
    settings: initial.settings, draft: initial.settings, saveState: 'idle' as SaveState
  })
  const [writer] = useState(() => settingsWriter(
    initial.settings,
    (patch) => api.setSettings(patch),
    (settings, saveState, draft) => setPreferences({ settings, saveState, draft })
  ))
  // 关标签 / 关程序 / 启动恢复，三张确认框互斥
  const [choice, setChoice] = useState<
    { type: 'tab'; id: string; pane?: string } | { type: 'quit' } | { type: 'boot' } | null
  >(null)
  const choiceRef = useRef(choice)
  choiceRef.current = choice
  useEffect(() => {
    enableHistory(settings.commandHistory, settings.historyDays, settings.historyExclusions)
  }, [settings.commandHistory, settings.historyDays, settings.historyExclusions])
  const gpuPanes = useGpuPanes(settings.gpuRendering, activeId, activePanes[activeId], tabs, paneGeoms)
  const currentPanes = paneGeoms[activeId]
  useEffect(() => {
    const zoom = currentPanes?.find((p) => p.zoomed)
    const ids = zoom ? [zoom.id] : currentPanes?.map((p) => p.id) ?? [activeId]
    for (const id of ids) {
      const term = terms.current.get(id)
      if (term) terminalWrites.flush(term)
    }
    api.visiblePanes(ids)
  }, [activeId, currentPanes])
  const [paste, setPaste] = useState<Paste | null>(null)
  const [tool, setTool] = useState<Tool | null>(null)
  const [interruption, setInterruption] = useState<{ attached: number; missing: string[] }>()
  const [notice, setNotice] = useState(false)
  const [connection, setConnection] = useState('ready')
  const disconnected = useRef(false)
  const replaying = useRef(new Set<string>())
  useEffect(observeProcesses, [])
  const [bgOpen, setBgOpen] = useState(false)
  // 启动询问挡住默认新标签时，外部目录请求先搁在这里，答完再开
  const bootDirsRef = useRef<Array<{ dir: string; agentId?: string }>>([])
  const [settingsOpen, setSettingsOpen] = useState(false)
  const settingsOpenRef = useRef(false)
  settingsOpenRef.current = settingsOpen
  const [exited, setExited] = useState<Set<string>>(() => new Set())
  const [paused, setPaused] = useState(new Set<string>())
  const terms = useRef(new Map<string, Terminal>())
  const { asleep, sweep } = useIdleTabs(tabs, activeId, settings.idleMinutes, tool === 'global', id => {
    const term = terms.current.get(id)
    return !!term && !paused.has(id) && !replaying.current.has(id) &&
      !term.hasSelection() && term.buffer.active.type === 'normal' &&
      term.buffer.normal.viewportY === term.buffer.normal.baseY && !hasOutputMarker(term) && !commandLines(id).length
  }, id => paneGeoms[id]?.map(p => p.id) ?? [id])
  const dormant = new Set(tabs.filter((t) => asleep.has(t.id) && !exited.has(t.id) && t.id !== activeId && !t.groupId && !t.pinned && tool !== 'global').map((t) => t.id))
  const dormantIds = useRef(new Set<string>())
  dormantIds.current = new Set([...dormant].flatMap((id) => paneGeoms[id]?.map((p) => p.id) ?? [id]))
  const weight = (id: string) => settings.preferActive && activeId === id ? 2 : 1
  const units = tabs.reduce((sum, tab) => dormant.has(tab.id) ? sum :
    sum + weight(tab.id) * (paneGeoms[tab.id]?.length || 1), 0)
  const budget = (id: string) => settings.scrollbackBudget && units
    ? Math.min(settings.scrollbackLines, Math.floor(settings.scrollbackBudget * weight(id) / units))
    : settings.scrollbackLines
  // e2e 快照用（--e2e-keep=prune 断言被裁标签的「会话已退出」态）
  const exitedRef = useRef(exited)
  exitedRef.current = exited
  // Tier 2 待批准的插件网络权限队列（每次弹队首；决策后 pluginHost 补挂帧）
  const [permPrompts, setPermPrompts] = useState<PluginPermPrompt[]>([])

  const decidePerm = (allow: boolean,choice?:import('../../../shared/types').PluginChoice) => {
    const p = permPrompts[0]
    if (!p) return
    void api.grantPluginPermission(p.id, p.requestId, allow,choice)
      .catch((e) => {
        console.error('[plugins] permission save failed:', e)
        setCreateError(tr('插件授权保存失败，请检查配置目录后重试'))
        setPermPrompts([])
      })
      .finally(() => {
        // 过期请求也重扫，始终以最新清单重建弹窗和帧。
        void refreshProfiles()
        // A permission review can begin in Settings. Focusing the hidden
        // terminal here would send subsequent keystrokes to its live shell.
        if (settingsOpenRef.current) {
          if (!document.activeElement?.closest('.settings'))
            document.querySelector<HTMLElement>('.settings')?.focus({ preventScroll: true })
        } else if (!activeDialog()) focusActiveTerm()
      })
  }
  // 标签分组：UI 态由渲染层维护，经 session:sync 上报主进程随会话持久化（跨重启恢复）
  const [groups, setGroups] = useState<TabGroup[]>([])
  // 广播中的组 id：纯运行时态，刻意不进 session:sync——重启/重开应用后广播一律
  // 复位为关，避免用户忘记广播仍开着而把密码敲进多台机器
  const [pausedGroup, pauseBroadcast] = useState('')
  const [broadcastGroups, setBroadcastGroups] = useState<Set<string>>(() => new Set())
  const broadcastRef = useRef(new Set<string>())
  broadcastRef.current = broadcastGroups
  // 终端右键菜单：坐标 + 打开瞬间的可复制状态与目标 pane（随打开冻结，避免
  // 后续选择/焦点变化影响已开菜单；右键前的 mousedown 已把该 pane 切成活跃）
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; canCopy: boolean; termId: string } | null>(null)
  // AI Agent 列表（右键「启动 AI Agent」子菜单数据源）：挂载/窗口聚焦/设置
  // 变更/右键时后台重探，不阻塞菜单渲染（下次打开即吸收新装条目）
  const [agents, setAgents] = useState<AgentEntry[]>([])
  const refreshAgents = useCallback(() => {
    void api.listAgents().then(setAgents)
  }, [])
  // 「管理 AI Agent…」入口带出的设置页定位区块（打开时消费；关闭即清回默认）
  const [settingHit, setSettingHit] = useState<SettingHit | null>(null)
  const [settingsSection, setSettingsSection] = useState<'agents' | 'ssh' | 'plugins' | 'search' | null>(null)
  // 新建终端失败提示（tmux 死了/profile 失效等），下次成功即清除
  const [pluginNotice,setPluginNotice]=useState('')
  const noticeTimer=useRef<number>()
  const showNotice = useCallback((text: string) => {
    window.clearTimeout(noticeTimer.current)
    setPluginNotice(text)
    noticeTimer.current = window.setTimeout(() => setPluginNotice(''), 5000)
  }, [])
  const [createError, setCreateError] = useState(initial.firstTabError ?? '')
  // 命令面板开关（Ctrl+Shift+P；纯运行时态，不持久化）
  const [paletteOpen, setPaletteOpen] = useState(false)
  const paletteOrigin = useRef<HTMLElement | null>(null)
  // 终端查找框开关（Ctrl+Shift+F；纯运行时态）+ 上次查询词记忆（重开预填）。
  // 查询词由 TermSearch 渲染期实时回写 lastQuery——外部收起（设置页/面板打开）
  // 不走 onClose 也能留住当前词
  const [searchOpen, setSearchOpen] = useState(false)
  const lastQuery = useRef('')
  const searchOpenRef = useRef(false)
  searchOpenRef.current = searchOpen
  // 代码级插件（L3）的注册物快照：面板命令/动态主题/状态栏项/面板清单。
  // pluginHost 单订阅推送，插件脚本异步注册时经 onHostChange 到达这里
  const [hostSnap, setHostSnap] = useState<HostSnapshot>({ commands: [], themes: [], panels: [], runtime: {} })
  // 插件面板（panel 型代码插件的可见宿主）：开关与激活项是纯运行时态（同
  // paletteOpen，不持久化）；body 容器 ref 交给 pluginHost 命令式挂帧
  const [pluginPanelOpen, setPluginPanelOpen] = useState(false)
  const [activePanel, setActivePanel_] = useState<string | null>(null)
  const [pendingFile, setPendingFile] = useState<{ path: string } | null>(null)
  const fileRequest = useRef(0)
  const pluginPanelBodyRef = useRef<HTMLDivElement>(null)
  const pluginPanelOpenRef = useRef(false)
  pluginPanelOpenRef.current = pluginPanelOpen
  // 用户手动重命名后，shell 上报的标题不再覆盖
  const [tabDirectories, setTabDirectories] = useState<Record<string, string>>({})
  const updateTabDirectory = useCallback((id: string, cwd: string) => {
    setTabDirectories((prev) => prev[id] === cwd ? prev : { ...prev, [id]: cwd })
  }, [])
  const [paneNames, setPaneNames] = useState<Record<string, string>>({})
  const [naming, setNaming] = useState('')
  const [closedTabs, setClosedTabs] = useState<ClosedTab[]>([])
  const recentIds = useRef<string[]>([])
  useEffect(() => {
    const ids = new Set(tabs.map((t) => t.id))
    recentIds.current = [...new Set([activeId, ...recentIds.current, ...ids])].filter((id) => ids.has(id))
  }, [activeId, tabs])
  const previous = () => recentIds.current.find((id) => id !== activeId && !exited.has(id))
  const renamed = useRef(new Set<string>())
  const currentWindow = useRef<WindowState>()
  currentWindow.current = { tabs, active: activeId, groups, renamed: renamed.current, settings, names: paneNames }
  const [closedLayout, setClosedLayout] = useState<Workspace>()
  useAutoSnapshot(currentWindow, disconnected, settings, setCreateError)
  // 单点分发：所有终端实例注册在这里，一个 onData 订阅服务全部标签
  useEffect(() => {
    for (const t of terms.current.values()) selectUnicode(t, settings.graphemes)
  }, [settings.graphemes])
  const pendingHit = useRef<Hit>()
  // Search is optional. A resumed pane may reuse its id with a new Terminal.
  const searchAddons = useRef(new WeakMap<Terminal, SearchAddon>())
  const searchAddon = useCallback((id: string) => {
    const term = terms.current.get(id)
    if (!term) return
    let addon = searchAddons.current.get(term)
    if (!addon) {
      addon = new SearchAddon()
      term.loadAddon(addon)
      searchAddons.current.set(term, addon)
    }
    return addon
  }, [])
  // 早期输出缓冲：瞬逝命令（echo/一次性脚本）的 %output 可能跑赢 TermView 挂载
  // 注册，届时 terms.get(id) 为空、直接 write 会静默丢数据（交互 shell 提示符
  // 到得晚所以从未暴露；插件快捷命令让它成一等场景）。按 id 暂存，注册时冲刷
  const earlyData = useRef(new Map<string, string[]>())
  const writeTerm = (id: string, d: string, token?: number) => {
    const ack = token ? () => api.parsed(id, token) : undefined
    if (dormantIds.current.has(id)) { ack?.(); return }
    const t = terms.current.get(id)
    if (t && !replaying.current.has(id)) {
      terminalWrites.write(t, d, ack)
      return
    }
    ack?.()
    const buf = earlyData.current.get(id) ?? []
    if (t || buf.length < 400) buf.push(d) // 上限防永不注册的 id 泄漏
    earlyData.current.set(id, buf)
  }
  const tabsRef = useRef<TermInfo[]>([])
  const activeRef = useRef('')
  tabsRef.current = tabs
  activeRef.current = activeId
  const paneGeomsRef = useRef(paneGeoms)
  paneGeomsRef.current = paneGeoms
  // 最近一次未 zoom 的 pane 几何（zoom 中邻接导航的基准，见 onPanes 订阅处注释）
  const unzoomedGeoms = useRef<Record<string, PaneGeom[]>>({})
  const activePanesRef = useRef(activePanes)
  activePanesRef.current = activePanes
  // 每段输出都要找所属标签，只在布局变化时重建索引。
  const paneOwners = useRef(new Map<string, string>())
  paneOwners.current = useMemo(() => {
    const owners = new Map<string, string>()
    for (const tab of tabs) owners.set(tab.id, tab.id)
    for (const [tab, panes] of Object.entries(paneGeoms)) {
      for (const p of panes) owners.set(p.id, tab)
    }
    return owners
  }, [paneGeoms, tabs])
  const tabOfPane = (id: string) => paneOwners.current.get(id)
  const activePaneOf = useCallback((tabId: string) =>
    activePane(tabId, paneGeomsRef.current[tabId], activePanesRef.current[tabId]), [])
  const resolveActiveTermId = useCallback(() => activePaneOf(activeRef.current), [activePaneOf])
  const groupsRef = useRef<TabGroup[]>([])
  groupsRef.current = groups
  const pluginInfosRef = useRef<PluginInfo[]>([])
  pluginInfosRef.current = pluginInfos
  // 合并视图：用户 profiles + 插件注入的 profile（id 已是「插件:局部」全局唯一）。
  // 菜单/侧栏/面板/默认 profile 全走这一份单一消费面，插件 profile 无需特判
  const allProfiles = useMemo(
    () => [...profiles, ...pluginInfos.flatMap((p) => p.profiles)],
    [profiles, pluginInfos]
  )
  const profilesRef = useRef<Profile[]>([])
  profilesRef.current = allProfiles
  // 配色全集 = themes 目录 + 插件主题包 + 代码级插件动态注册（id 命名空间化
  // 含 /，不会与全局撞）
  const themeDefs = useMemo(
    () => [...themeList, ...pluginInfos.flatMap((p) => p.themes), ...hostSnap.themes],
    [themeList, pluginInfos, hostSnap.themes]
  )
  // pluginHost 的 setScheme 依赖要读最新 themeDefs（含动态主题），走 ref 免闭包过期
  const themeDefsRef = useRef(themeDefs)
  themeDefsRef.current = themeDefs
  // newTab 会被挂载时的闭包（快捷键/onOpenDir）长期持有，设置走 ref 避免拿到过期值
  const settingsRef = useRef(settings)
  settingsRef.current = settings

  // 主题三态 → 实际深浅：显式深/浅是常量；system 跟随 prefers-color-scheme
  // （主进程 themeSource 驱动，含运行中的系统深浅切换），订阅同一通路即可全覆盖
  const theme = settings.theme
  const dark = useSyncExternalStore(subscribeScheme, () => resolveDark(theme))
  // 生效配色方案：themes 异步加载前列表为空 → pickScheme 回退内建，数据到位自然切换；
  // memo 保证无关渲染不产生新对象（下面的 [scheme] effect 靠引用相等去重）
  const scheme = useMemo(
    () => pickScheme(themeDefs, dark, settings),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [themeDefs, dark, settings.darkTheme, settings.lightTheme]
  )
  // 深浅落到 <html data-theme>（CSS 变量组挂这里），并记 localStorage 供下次启动预应用
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    rememberTheme(theme)
  }, [dark, theme])
  // 自定义配色的 UI 变量走 <html> 内联样式覆盖 :root 基线（清除即回退级联），
  // 同时缓存两侧最近生效值，供 preapplyTheme 防自定义主题首帧闪内建色
  useEffect(() => {
    applyUiVars(scheme.ui)
    rememberSchemeVars(dark, scheme)
    // 等宿主的 CSS 变量生效后再通知插件读取，包含系统深浅切换。
    emitTmEvent('scheme-changed', { schemeId: scheme.id })
  }, [scheme, dark])
  // xterm 画布不走 CSS：所有已开终端随方案整体换调色板（partial 已在 pickScheme
  // 与内建合并成套，不会出现缺省色打回 xterm 默认的问题）
  useEffect(() => {
    for (const t of terms.current.values()) t.options.theme = scheme.terminal
  }, [scheme])

  // 总开关关闭时广播态全部撤下（设置页即时生效）：组头开关随 UI 消失，
  // 残留的广播组会让输入悄悄复制，必须显式清空
  useEffect(() => {
    if (!settings.groupBroadcast) {
      setBroadcastGroups(new Set())
      pauseBroadcast('')
    }
  }, [settings.groupBroadcast])

  useEffect(() => {
    if (!activeId) return
    markOutput(activeId, false)
    emitTmEvent('tab-activated', { id: activeId })
  }, [activeId])

  // 显隐切换后、绘制前统一移交标签和分屏的焦点。尚未挂载的分屏由 TermView 接力。
  const focusedId = activePaneOf(activeId)
  useLayoutEffect(() => {
    const term = terms.current.get(focusedId)
    if (!term || term.textarea === document.activeElement) return
    if (!activeDialog()) term.focus()
  }, [activeId, focusedId])

  // 正常变化合并上报，停泊和退出前立即刷新，避免刚改过的标题或分组丢失。
  const syncSession = () => {
    api.syncSession({
      tabs: tabsRef.current.map((t) => ({ ...t, renamed: renamed.current.has(t.id) })),
      groups: groupsRef.current,
      activeId: activeRef.current
    })
  }
  useEffect(() => {
    if (!tabs.length) return
    const timer = setTimeout(syncSession, 300)
    return () => clearTimeout(timer)
  }, [tabs, groups, activeId])

  const applySettings = useCallback((patch: Partial<AppSettings>) => {
    void writer.save(patch).then(() => {
      if ('customAgents' in patch || 'hiddenAgents' in patch) refreshAgents()
      if (patch.theme) emitTmEvent('theme-changed', { theme: patch.theme })
    }, () => {
      if (!settingsOpenRef.current) setCreateError(tr('无法保存设置，请检查配置目录权限和磁盘空间。'))
    })
  }, [refreshAgents, writer])

  const activateTab = useCallback((id: string) => {
    if (id === activeRef.current) terms.current.get(activePaneOf(id))?.focus()
    setActiveId(id)
    setSettingsOpen(false)
    const gid = tabsRef.current.find((t) => t.id === id)?.groupId
    if (gid) {
      setGroups((gs) => gs.map((g) => (g.id === gid && g.collapsed ? { ...g, collapsed: false } : g)))
    }
  }, [activePaneOf])

  const focusActiveTerm = useCallback(() => {
    terms.current.get(resolveActiveTermId())?.focus()
  }, [resolveActiveTermId])

  function preferredProfileId() {
    const ps = profilesRef.current
    const { defaultProfileId: def, connections } = settingsRef.current
    const local = ps.filter((p) => !connections.some((c) => c.id === p.id))
    return ps.find((p) => p.id === def && p.available !== false)?.id ??
      (local.find((p) => p.available !== false) ?? local[0])?.id
  }

  function showCreatedTab(info: TermInfo) {
    setCreateError('')
    setTabs((ts) => [...ts, info])
    setActiveId(info.id)
    setSettingsOpen(false)
    emitTmEvent('tab-created', { id: info.id, profileId: info.profileId })
  }

  const newTab = useCallback(async (profileId?: string, cwd?: string): Promise<TermInfo | undefined> => {
    if (disconnected.current) return
    const pid = profileId || preferredProfileId()
    if (!pid) return undefined
    let info: TermInfo
    try {
      info = await api.createTerm(pid, cwd)
    } catch (e) {
      // 后端不可用（tmux 缺失/服务器死了）不能只静默 reject：用户按了新建却毫无反馈
      console.error('[term] create failed:', e)
      setCreateError(e instanceof Error ? e.message : String(e))
      return undefined
    }
    showCreatedTab(info)
    return info
  }, [])

  const previewChange = usePaneEvent((id: string, path: string) => openFileLink(id, path, true))
  useLayoutEffect(() => {
    let alive = true
    // 代码级插件宿主：先装全局对象与依赖（脚本注入前必须就位），再订阅快照
    initPluginHost({
      newTab,
      activateTab,
      activePane:()=>activePaneOf(activeRef.current),
      previewChange,
      insight:(id,request,pane,kind)=>api.pluginInsight(id,request,pane,kind),
      selection:()=>terms.current.get(activePaneOf(activeRef.current))?.getSelection()??'',
      showNotice,
      getTabs: () => tabsRef.current,
      getActiveId: () => activeRef.current,
      getThemeDefs: () => themeDefsRef.current,
      getSettings: () => settingsRef.current,
      applySettings,
      openSettings: () => setSettingsOpen(true),
      // 插件 API 仍将文本换行当作 Enter，键盘和鼠标的原始字节不做转换。
      writeInput: (tabId, data) => api.write(activePaneOf(tabId), data.replace(/\r?\n/g, '\r')),
      pluginFsCall: (id, op, args) => api.pluginFsCall(id, op, args),
      termCwd: (tabId) => api.termCwd(activePaneOf(tabId)),
      closePluginPanel: () => {
        setPluginPanelOpen(false)
        focusActiveTerm()
      },
      // 帧内主题适配数据源：当前方案的 ui 键 CSS 变量（ThemeUiVar 键名与
      // :root 变量名一一对应），scheme-changed 事件后插件重拉
      getUiColors: () => {
        const cs = getComputedStyle(document.documentElement)
        const out: Record<string, string> = {}
        for (const key of [...THEME_UI_VARS, 'key', 'ember', 'danger']) {
          const v = cs.getPropertyValue(`--${key}`).trim()
          if (v) out[key] = v
        }
        return out
      },
      getPanelBodyEl: () => pluginPanelBodyRef.current
    })
    onHostChange(setHostSnap)
    // 先订阅外部目录请求（Nautilus 右键 / CLI），再做 ready 握手取走排队项。
    // agentId 存在 = 在该目录启动指定 agent（Nautilus 子菜单 / --agent=）
    const offQuit = api.onQuitPrompt(() => {
      if (!alive) return
      setPaste(null)
      setTool(null)
      setChoice({ type: 'quit' })
    })
    const offOpenDir = api.onOpenDir((req) => {
      if (req.agentId) void launchAgent(req.agentId, { dir: req.dir })
      else void newTab(undefined, req.dir)
    })
    const agentScan = window.requestIdleCallback(() => {
      refreshAgents()
      window.addEventListener('focus', refreshAgents)
    }, { timeout: 500 })
    const offConnection = api.onConnection((state) => {
      disconnected.current = state !== 'ready'
      setConnection(state)
      if (disconnected.current) {
        setPaste(null)
        setBgOpen(false)
        setChoice((prev) => prev?.type === 'tab' ? null : prev)
      } else setCreateError('')
    })
    const offRepaint = api.onRepaint((id, text) => {
      // RIS 与旧输出排在同一解析队列内，避免异步 write 越过重置。
      writeTerm(id, '\x1bc' + text)
    })
    const offData = api.onData((id, d, token) => {
      writeTerm(id, d, token)
      const tabId = tabOfPane(id)
      if (tabId && tabId !== activeRef.current && terms.current.has(id)) markOutput(tabId, true)
      dispatchTermData(tabId ?? id, d)
    })
    // pane 布局权威推送（split/resize/pane 死亡塌缩后的 %layout-change 对账）
    const offPanes = api.onPanes((tabId, panes) => {
      const labels = panes.filter((p) => p.caption)
      if (labels.length) setPaneNames((prev) => ({ ...Object.fromEntries(labels.map((p) => [p.id, p.caption!])), ...prev }))
      setPaneGeoms((prev) => ({ ...prev, [tabId]: panes }))
      setActivePanes((prev) => {
        const id = activePane(tabId, panes, prev[tabId])
        return id === prev[tabId] ? prev : { ...prev, [tabId]: id }
      })
      // 未 zoom 的几何快照：zoom 态下 paneGeoms 是满铺值（邻接导航判定失效），
      // Ctrl+Alt+方向导航换用快照算目标。zoomed pane 自身的原几何无从恢复，
      // 快照缺失时（恢复即 zoom 的边角）导航静默无动作，退出放大后自然补齐
      if (!panes.some((p) => p.zoomed)) unzoomedGeoms.current[tabId] = panes
    })
    const offExit = api.onExit((id) => {
      // pane 级退出语义分叉：id 是 pane 的 termId。非首 pane 死 → 即刻从布局
      // 除名（tmux 已销毁该 pane，幸存者拉伸补位）；首 pane（id==tabId）死且
      // window 还有别的 pane → tab 仍在、活跃 pane 迁移；否则 window 级死亡
      // → 现状语义：保留最后一帧画面 + [会话已退出] 标记
      const tabId = tabOfPane(id)
      if (!tabId) return // tab 已删（closeTab 竞态残留）：静默
      const rest = (paneGeomsRef.current[tabId] ?? []).filter((p) => p.id !== id)
      if (rest.length > 0) {
        setPaneGeoms((prev) =>
          tabId in prev ? { ...prev, [tabId]: (prev[tabId] ?? []).filter((p) => p.id !== id) } : prev
        )
        setActivePanes((prev) =>
          prev[tabId] === id ? { ...prev, [tabId]: rest[0]?.id ?? tabId } : prev
        )
        return
      }
      if (dormantIds.current.has(id)) {
        earlyData.current.set(id, ['\x1b[90m[' + tr('休眠期间会话已退出，未保留屏幕内容') + ']\x1b[0m\r\n'])
      } else writeTerm(id, '\r\n\x1b[90m[' + tr('会话已退出') + ']\x1b[0m\r\n')
      setExited((s) => {
        const next = new Set(s)
        next.add(tabId)
        return next
      })
    })
    // The restore handshake releases any buffered output after subscription.
    // Never start the default shell twice, even if its first launch failed.
    const started = initial.firstTab || initial.firstTabError !== undefined
    const session = api.restoreSession(started ? undefined : preferredProfileId())
    const prompts = loadCodePlugins(pluginInfosRef.current)
    if (prompts.length) setPermPrompts(prompts)
    if (initial.firstTab) {
      const { id, profileId } = initial.firstTab
      emitTmEvent('tab-created', { id, profileId })
    }
    void session.then(({ dirs, restored, created }) => {
      if (!alive) return
      if (created) {
        showCreatedTab(created)
        return
      }
      // 会话恢复先于外部目录请求：--open-dir / --agent 冷启动（Nautilus 右键）
      // 此前会直接跳过恢复，留下已附着却不可见的会话；且 newTab 抢在主进程
      // 附着流程完成前执行，新窗口会落进附着的副产品 session 被连带销毁
      //（永久空白标签）。先取恢复态，再追加目录标签，两件事都被主进程启动
      // 门闩串行化。恢复成功则不再裸启动开默认终端
      if (restored?.interrupted) {
        setInterruption({ attached: restored.tabs.length, missing: restored.missing ?? [] })
        setNotice(true)
      }
      if (restored && restored.tabs.length > 0) {
        restored.renamed.forEach((id) => renamed.current.add(id))
        tabsRef.current = restored.tabs
        groupsRef.current = restored.groups
        setTabs(restored.tabs)
        setGroups(restored.groups)
        setActiveId(restored.activeId || restored.tabs[0]!.id)
      }
      // 上次「移到后台」退出：先问，默认新标签和外部目录都等用户答完
      if (restored?.promptRestore) {
        bootDirsRef.current = dirs
        setChoice({ type: 'boot' })
        return
      }
      for (const d of dirs) {
        if (d.agentId) void launchAgent(d.agentId, { dir: d.dir })
        else void newTab(undefined, d.dir)
      }
      if (restored && !dirs.length && !tabsRef.current.length) void newTab()
    }).catch((error) => {
      if (alive) setCreateError(error instanceof Error ? error.message : String(error))
    })
    return () => {
      alive = false
      offData()
      offConnection()
      offRepaint()
      offPanes()
      offExit()
      offOpenDir()
      offQuit()
      window.cancelIdleCallback(agentScan)
      window.removeEventListener('focus', refreshAgents)
    }
  }, [activateTab, activePaneOf, applySettings, focusActiveTerm, initial.firstTab, initial.firstTabError, newTab, previewChange, refreshAgents, showNotice])

  // 在指定目录（dir，外部指名）或某 pane 的当前工作目录（fromTermId，右键菜单）
  // 新标签启动 AI Agent：与 newTab 同构收尾。解析失败主进程已回退为普通终端标签
  // 并发系统通知，这里按成功路径处理（标题为目录名）
  const launchAgent = async (
    agentId: string,
    opts?: { dir?: string; fromTermId?: string }
  ): Promise<TermInfo | undefined> => {
    let info: TermInfo
    try {
      info = await api.launchAgent(agentId, opts)
    } catch (e) {
      console.error('[agent] launch failed:', e)
      setCreateError(e instanceof Error ? e.message : String(e))
      return undefined
    }
    setCreateError('')
    setTabs((ts) => [...ts, info])
    setActiveId(info.id)
    setSettingsOpen(false)
    emitTmEvent('tab-created', { id: info.id, profileId: info.profileId })
    return info
  }

  // Ctrl+Tab 循环切换。
  const cycleTab = (dir: 1 | -1) => {
    const ts = tabsRef.current
    if (!ts.length) return
    const i = ts.findIndex((t) => t.id === activeRef.current)
    activateTab(ts[(i + dir + ts.length) % ts.length].id)
  }

  // ── 分屏操作 ──

  // pane 聚焦（点击 pane / Ctrl+Alt+方向导航）：本地切活跃 pane + 同步 tmux 侧
  // active（外部 attach 时焦点语义一致）
  const focusPane = (id: string) => {
    const tabId = tabOfPane(id)
    if (!tabId) return
    setActivePanes((prev) => (prev[tabId] === id ? prev : { ...prev, [tabId]: id }))
    api.selectPane(id)
  }

  // 在当前活跃 pane 旁分出新 pane（iTerm 惯例：D 左右 / E 上下）。新 pane 的
  // 焦点经 setActivePanes 记账，[activePanes] effect 与 TermView 挂载 focus 接力
  const doSplit = async (dir: SplitDir) => {
    const tabId = activeRef.current
    if (!tabId) return
    try {
      const id = await api.splitPane(tabId, activePaneOf(tabId), dir)
      setActivePanes((prev) => ({ ...prev, [tabId]: id }))
      setCreateError('')
    } catch (e) {
      console.error('[pane] split failed:', e)
      setCreateError(e instanceof Error ? e.message : String(e))
    }
  }

  const closePane = async (id: string, confirmed = false) => {
    if (disconnected.current) return
    if (!confirmed && choiceRef.current) return
    const tabId = tabOfPane(id)
    if (!tabId) return
    const rest = (paneGeomsRef.current[tabId] ?? []).filter((p) => p.id !== id)
    if (rest.length === 0) {
      if (confirmed) return
      closeTab(tabId)
      return
    }
    if (!confirmed) {
      const busy = await api.paneBusy(id).catch(() => true)
      if (disconnected.current || choiceRef.current || tabOfPane(id) !== tabId) return
      if (busy) {
        setChoice({ type: 'tab', id: tabId, pane: id })
        return
      }
    }
    if (!paneGeomsRef.current[tabId]?.some((p) => p.id !== id)) return
    api.killPane(id)
    setPaneGeoms((prev) =>
      tabId in prev ? { ...prev, [tabId]: (prev[tabId] ?? []).filter((p) => p.id !== id) } : prev
    )
    setActivePanes((prev) =>
      prev[tabId] === id ? { ...prev, [tabId]: rest[0]?.id ?? tabId } : prev
    )
  }

  const swapPanes = async (from: string, to: string) => {
    const tab = activeRef.current
    if (disconnected.current || tabOfPane(from) !== tab || tabOfPane(to) !== tab) return
    try {
      await api.swapPanes(from, to)
      if (tab === activeRef.current && tabOfPane(from) === tab) {
        setActivePanes((prev) => ({ ...prev, [tab]: from }))
        setCreateError('')
      }
    } catch (e) { setCreateError(String(e)) }
  }
  const transfer = async (from: string, to?: string) => {
    if (disconnected.current) return
    try {
      const { dest, id, removed, created } = await api.transferPane(from, to)
      if (removed) removeTabs([removed])
      if (created) {
        setTabs((ts) => [...ts, created])
        emitTmEvent('tab-created', { id, profileId: created.profileId })
      }
      setPaneNames((names) => {
        if (!names[from]) return names
        const copy = { ...names, [id]: names[from] }
        delete copy[from]
        return copy
      })
      setActivePanes((prev) => ({ ...prev, [dest]: id }))
      activateTab(dest)
      setCreateError('')
    } catch (e) { setCreateError(String(e)) }
  }
  const mergeTab = (source: string, to: string) => {
    if (paneGeomsRef.current[source]?.length !== 1 || tabsRef.current.find((t) => t.id === source)?.pinned) {
      setCreateError(tr('仅可将未固定的单窗格标签合并。请先拆出分屏或取消固定。'))
      return
    }
    void transfer(activePaneOf(source), to)
  }
  const mergePrevious = () => {
    const tab = previous()
    if (tab) mergeTab(activeId, activePaneOf(tab))
  }
  const arrange = async (layout: Parameters<typeof api.arrangePanes>[1]) => {
    if (disconnected.current || (paneGeomsRef.current[activeRef.current]?.length ?? 0) < 2) return
    try {
      await api.arrangePanes(resolveActiveTermId(), layout)
      setCreateError('')
    } catch (e) { setCreateError(String(e)) }
  }

  // Ctrl+Alt+方向：几何邻接导航（paneGeoms 在手，无 IPC 往返）。left = 行区间
  // 与当前 pane 重叠且右边缘贴到当前左侧的最近 pane，其余方向对称
  const cyclePane = (dir: 'left' | 'right' | 'up' | 'down', swap = false) => {
    const tabId = activeRef.current
    let panes = paneGeomsRef.current[tabId]
    if (!tabId || !panes || panes.length < 2) return
    // zoom 态下几何是满铺值（邻接判定永远落空），换用最近一次未 zoom 的快照；
    // 命中目标后 focusPane 的 select-pane 会让 tmux 自动退出放大（实测 3.2a）
    if (panes.some((p) => p.zoomed)) {
      panes = unzoomedGeoms.current[tabId] ?? []
      if (panes.length < 2) return
    }
    const cur = panes.find((p) => p.id === activePaneOf(tabId))
    if (!cur) return
    let best: PaneGeom | undefined
    for (const p of panes) {
      if (p.id === cur.id) continue
      const overlapY = p.y < cur.y + cur.rows && p.y + p.rows > cur.y
      const overlapX = p.x < cur.x + cur.cols && p.x + p.cols > cur.x
      if (dir === 'left' && p.x + p.cols <= cur.x && overlapY) {
        if (!best || p.x > best.x) best = p
      } else if (dir === 'right' && p.x >= cur.x + cur.cols && overlapY) {
        if (!best || p.x < best.x) best = p
      } else if (dir === 'up' && p.y + p.rows <= cur.y && overlapX) {
        if (!best || p.y > best.y) best = p
      } else if (dir === 'down' && p.y >= cur.y + cur.rows && overlapX) {
        if (!best || p.y < best.y) best = p
      }
    }
    if (best) {
      if (swap) void swapPanes(cur.id, best.id)
      else focusPane(best.id)
    }
  }

  // Ctrl+Shift+Enter 放大/还原当前 pane（tmux resize-pane -Z 的 toggle）：几何
  // 变化经 term:panes 权威推送回摆，焦点留在原 pane（zoom 的正是它）。单 pane
  // 无意义不动作；zoom 态随 tmux 会话存活，恢复免费
  const zoomToggle = () => {
    const tabId = activeRef.current
    const panes = tabId ? paneGeomsRef.current[tabId] : undefined
    const cur = tabId ? activePaneOf(tabId) : ''
    if (!tabId || !cur || !panes || panes.length < 2) return
    api.zoomPane(cur)
  }

  // 重拉 profile 列表：主进程每次 list 都重探 PATH（并补齐新装的内建 shell），
  // ＋ 菜单与命令面板打开时调用，运行中安装的 shell 无需重启立即可选
  // 重拉 profile/插件列表：主进程每次 list 都重扫（PATH 重探 + 插件目录重扫），
  // ＋ 菜单与命令面板打开时调用，运行中新增无需重启立即可选
  const refreshProfiles = () => {
    return Promise.all([api.listProfiles(), api.listPlugins()]).then(([ps, infos]) => {
      pluginInfosRef.current = infos
      profilesRef.current = [...ps, ...infos.flatMap((p) => p.profiles)]
      setProfiles(ps)
      setPluginInfos(infos)
      // 代码级插件：新出现的挂帧、消失的摘注册物销毁 realm（与 plugins:list
      // 同一节拍）；未决策的网络权限进批准队列
      setPermPrompts(loadCodePlugins(infos))
    })
  }

  // 命令面板的 profile 命令与 ＋ 菜单同源：面板打开瞬间同步刷新一次
  useEffect(() => {
    if (paletteOpen) refreshProfiles()
  }, [paletteOpen])

  // 设置页打开时重扫配色与插件：运行中新增/编辑的 themes/*.json、增删插件
  // 目录无需重启即可选（refreshProfiles 连带重拉插件，其主题包进 themeDefs）
  useEffect(() => {
    if (settingsOpen) {
      void api.listThemes().then(setThemeList)
      refreshProfiles()
    } else {
      setSettingsSection(null)
      setSettingHit(null)
    }
  }, [settingsOpen])

  // 给 TabBar 的默认终端：设置了且本机可用才生效，否则视为未设置（+ 打开菜单）；
  // 合并视图下插件 profile 亦可被设为默认（id 全局唯一）
  const defaultProfileId =
    settings.defaultProfileId &&
    allProfiles.some((p) => p.id === settings.defaultProfileId && p.available !== false)
      ? settings.defaultProfileId
      : ''

  // 声明式插件的面板命令段：动作词汇在此映射到 App 既有回调——launch 走
  // newTab（term:create 主进程侧按 id 解析插件 profile）、open-settings/
  // toggle-sidebar/set-theme 直连、set-scheme 按方案自身 type 落到对应设置项；
  // launch 的 profile 不可用或 set-scheme 引用不存在的方案时置灰不执行
  const pluginCommands: PaletteCommand[] = useMemo(() => {
    const out: PaletteCommand[] = []
    for (const info of pluginInfos) {
      if(info.panel&&!info.disabled)out.push({key:'panel:'+info.id,label:tr('打开插件 · {0}',pluginLabel(info).name),keywords:'plugin panel '+info.id,action:()=>{setActivePanel_(info.id);setPluginPanelOpen(true)}})
      for (const c of info.commands) {
        const base = { key: `plugin:${info.id}:${c.id}`, label: c.label, keywords: c.keywords, hint: c.hint }
        if (c.action.type === 'launch') {
          const pid = `${info.id}:${c.action.profile}`
          out.push({
            ...base,
            disabled: allProfiles.find((p) => p.id === pid)?.available === false,
            action: () => void newTab(pid)
          })
        } else if (c.action.type === 'open-settings') {
          out.push({ ...base, action: () => setSettingsOpen(true) })
        } else if (c.action.type === 'toggle-sidebar') {
          out.push({ ...base, action: () => applySettings({ sidebarVisible: !settingsRef.current.sidebarVisible }) })
        } else if (c.action.type === 'set-theme') {
          const mode = c.action.mode
          out.push({ ...base, action: () => applySettings({ theme: mode }) })
        } else {
          const schemeId = c.action.id
          const def = themeDefs.find((t) => t.id === schemeId)
          out.push({
            ...base,
            disabled: !def,
            action: def
              ? () => applySettings(def.type === 'dark' ? { darkTheme: def.id } : { lightTheme: def.id })
              : undefined
          })
        }
      }
    }
    return out
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pluginInfos, allProfiles, themeDefs, language])

  // 组内最后一个成员离开（关闭/移出/固定）时组自动消失
  const pruneGroups = (ts: TermInfo[]) => {
    setGroups((gs) => {
      const live = new Set(ts.map((t) => t.groupId).filter((g): g is string => !!g))
      const next = gs.filter((g) => live.has(g.id))
      if (next.length !== gs.length) groupsRef.current = next
      return next.length === gs.length ? gs : next
    })
  }

  // 从界面拿掉标签，不碰 tmux。先写 ref，避免紧接着的 term:exit 还把已关标签画成「会话已退出」
  const removeTabs = (ids: string[]) => {
    if (!ids.length) return
    const removed = new Set(ids)
    const before = tabsRef.current
    const idx = before.findIndex((t) => t.id === activeRef.current)
    const next = before.filter((t) => !removed.has(t.id))
    tabsRef.current = next
    setTabs(next)
    pruneGroups(next)
    const omitRemoved = <T,>(prev: Record<string, T>) => {
      const kept = { ...prev }
      for (const id of removed) delete kept[id]
      return kept
    }
    setPaneGeoms(omitRemoved)
    setTabDirectories(omitRemoved)
    setActivePanes(omitRemoved)
    setExited((prev) => new Set([...prev].filter((id) => !removed.has(id))))
    if (removed.has(activeRef.current)) {
      const right = before.slice(idx + 1).find((t) => !removed.has(t.id))
      activeRef.current = right?.id ?? next.at(-1)?.id ?? ''
      setActiveId(activeRef.current)
    }
    for (const id of removed) {
      delete unzoomedGeoms.current[id]
      renamed.current.delete(id)
      emitTmEvent('tab-closed', { id })
    }
  }

  // 直接结束：先摘界面再杀窗口，term:exit 到达时标签已不在
  const killTab = (id: string) => {
    if (disconnected.current) return
    const tab = tabsRef.current.find((t) => t.id === id)
    const state = currentWindow.current
    const save = tab && state && !exitedRef.current.has(id)
      ? capture({ ...state, tabs: [tab], active: id }, tab.title.slice(0, 60)) : null
    removeTabs([id])
    if (!tab || !save) { api.kill(id); return }
    void save.then((layout) => {
      const entry = layout.tabs[0]
      const cwd = entry.directories[entry.active]
      const profileId = entry.profiles?.[entry.active] ?? tab.profileId
      if (cwd) setClosedTabs((prev) => [{ title: tab.title, profileId, cwd, layout }, ...prev].slice(0, 20))
    }).catch(() => {}).finally(() => api.kill(id))
  }

  // 开关打开且标签正在跑 → 问移到后台还是直接关。否则干净退出，不弹窗
  const closeTab = (id: string) => {
    if (disconnected.current || choiceRef.current) return
    const tab = tabsRef.current.find((t) => t.id === id)
    if (!tab) return
    if (!settingsRef.current.keepSessionOnExit) {
      killTab(id)
      return
    }
    void api.tabBusy(id).catch(() => true).then((busy) => {
      if (disconnected.current || !tabsRef.current.some((t) => t.id === id) || choiceRef.current) return
      if (!busy) {
        killTab(id)
        return
      }
      setChoice({ type: 'tab', id })
    })
  }

  const parkTab = (id: string) => {
    setChoice(null)
    syncSession()
    void api.parkTab(id).then((ok) => {
      if (ok) removeTabs([id])
    })
  }

  // 后台拉回前台：固定标签插回固定块，分组不在前台时把组一并带回
  const adoptUnparked = (items: UnparkedTab[]) => {
    if (!items.length) return
    let next = tabsRef.current
    let gs = groupsRef.current
    for (const item of items) {
      if (item.renamed) renamed.current.add(item.tab.id)
      if (item.group && !gs.some((g) => g.id === item.group!.id)) gs = [...gs, item.group]
      next = insertTab(next, item.tab)
    }
    groupsRef.current = gs
    tabsRef.current = next
    setGroups(gs)
    setTabs(next)
    setActiveId(items[items.length - 1]!.tab.id)
    setBgOpen(false)
  }

  // 启动询问答完之后，补上被拦住的外部目录；选「暂不恢复」且窗口是空的再开一个普通终端
  const finishBoot = (openDefault: boolean) => {
    setChoice(null)
    const dirs = bootDirsRef.current
    bootDirsRef.current = []
    for (const d of dirs) {
      if (d.agentId) void launchAgent(d.agentId, { dir: d.dir })
      else void newTab(undefined, d.dir)
    }
    if (openDefault && !dirs.length && !tabsRef.current.length) void newTab()
  }

  const renameTab = (id: string, title: string) => {
    renamed.current.add(id)
    setTabs((ts) => ts.map((t) => (t.id === id ? { ...t, title } : t)))
    emitTmEvent('tab-renamed', { id, title })
  }

  // shell 通过 OSC 序列上报标题（如 ssh 到远端、进入目录时）；分屏后标题跟随
  // 各 tab 的活跃 pane，手动改名（renamed 按 tabId 记）后任何 pane 都不再覆盖
  const shellTitle = (id: string, title: string) => {
    if (!title) return
    const tabId = tabOfPane(id)
    if (!tabId || renamed.current.has(tabId)) return
    if (id !== activePaneOf(tabId)) return
    setTabs((ts) => ts.map((t) => (t.id === tabId ? { ...t, title } : t)))
  }

  const reorder = (from: number, to: number) => {
    setTabs((ts) => {
      const next = [...ts]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  // ── 固定/分组操作。不变量：固定标签是数组头部连续块、同组标签连续、固定标签永无 groupId ──

  // 固定：移到固定块尾并移出原组（固定与分组互斥）；取消固定：移到未固定区头部
  const togglePin = (id: string) => {
    const ts = tabsRef.current
    const t = ts.find((x) => x.id === id)
    if (!t) return
    const rest = ts.filter((x) => x.id !== id)
    // 锚点 = 其余标签里最后一个固定标签：固定插到它后面（固定块尾），取消固定也插到它后面（未固定区头）
    let anchor = -1
    for (let i = 0; i < rest.length; i++) if (rest[i].pinned) anchor = i
    const updated: TermInfo = t.pinned ? { ...t, pinned: false } : { ...t, pinned: true, groupId: undefined }
    const next = [...rest.slice(0, anchor + 1), updated, ...rest.slice(anchor + 1)]
    setTabs(next)
    pruneGroups(next)
  }

  // 归入新组：同步建组（默认名+轮选色）并返回组对象，供 TabBar 把组头置入重命名编辑态
  const addToNewGroup = (id: string): TabGroup => {
    const group: TabGroup = {
      id: crypto.randomUUID(),
      name: nextGroupName(groupsRef.current),
      color: nextGroupColor(groupsRef.current),
    }
    setGroups((gs) => [...gs, group])
    const { list, tab, insertAt } = takeTabOut(tabsRef.current, id)
    const next = [...list.slice(0, insertAt), { ...tab, groupId: group.id }, ...list.slice(insertAt)]
    setTabs(next)
    // 原组可能因此变空（换组场景）
    pruneGroups(next)
    return group
  }

  // 移入既有组：改组并挪到目标组块末尾
  const moveToGroup = (id: string, gid: string) => {
    const { list, tab } = takeTabOut(tabsRef.current, id)
    let at = list.length
    for (let i = 0; i < list.length; i++) if (list[i].groupId === gid) at = i + 1
    const next = [...list.slice(0, at), { ...tab, groupId: gid }, ...list.slice(at)]
    setTabs(next)
    pruneGroups(next)
  }

  // 移出组：挪到原组块右侧（原地清组会切断组）
  const removeFromGroup = (id: string) => {
    const { list, tab, insertAt } = takeTabOut(tabsRef.current, id)
    const next = [...list.slice(0, insertAt), { ...tab, groupId: undefined }, ...list.slice(insertAt)]
    setTabs(next)
    pruneGroups(next)
  }

  // 解散组：成员就地变回未分组（连续块整体清组不会切断任何东西，无需挪位）
  const dissolveGroup = (gid: string) => {
    setTabs(tabsRef.current.map((t) => (t.groupId === gid ? { ...t, groupId: undefined } : t)))
    setGroups((gs) => gs.filter((g) => g.id !== gid))
    setBroadcastGroups((bs) => {
      if (!bs.has(gid)) return bs
      const next = new Set(bs)
      next.delete(gid)
      return next
    })
  }

  // 组内广播开关（总开关 groupBroadcast 开启时组头/组菜单可见）
  const toggleGroupBroadcast = (gid: string) => {
    pauseBroadcast((paused) => paused === gid ? '' : paused)
    setBroadcastGroups((bs) => {
      const next = new Set(bs)
      if (next.has(gid)) next.delete(gid)
      else next.add(gid)
      return next
    })
  }

  // 分组侧栏开关（持久化设置；侧栏开启时标签栏隐藏，侧栏承担全部管理）
  const toggleSidebar = () => {
    applySettings({ sidebarVisible: !settingsRef.current.sidebarVisible })
  }

  // 插件面板开关（Ctrl+Shift+G / palette / 标签栏按钮三入口）：打开时把焦点
  // 交给面板帧（键鼠直达插件 UI），关闭归还活跃终端。无面板插件时打开只是
  // 空壳（header 关闭钮可退）——面板插件的加载走 plugins:list 常规链路
  const togglePluginPanel = () => {
    const next = !pluginPanelOpenRef.current
    setPluginPanelOpen(next)
    if (!next) focusActiveTerm()
  }
  // 切换可见面板帧（多面板插件共用一个 body 区）：pluginHost 侧同步显隐，
  // 渲染层 state 驱动 header 高亮，焦点随切换进帧
  const selectPluginPanel = (pluginId: string) => {
    setActivePanel_(pluginId)
  }

  // 全局快捷键只在初次渲染时绑定，等面板可见且帧已加载再交接焦点。
  const focusSelectedPanel = usePaneEvent((id: string) => {
    // Opening a preview from output should leave the user free to keep typing in the CLI.
    if (!pendingFile) focusPanelFrame(id)
  })
  const panelId = hostSnap.panels.find((p) => p.pluginId === activePanel)?.pluginId ??
    hostSnap.panels.find(p=>p.builtin&&p.pluginId==='files')?.pluginId ?? hostSnap.panels[0]?.pluginId
  useEffect(() => {
    setPermPrompts(showPanel(pluginPanelOpen&&!settingsOpen&&panelId?panelId:null))
    if (!panelId) return
    setActivePanel_(panelId)
    setActivePanel(panelId)
    if (pluginPanelOpen&&!settingsOpen) focusSelectedPanel(panelId)
  }, [pluginPanelOpen, panelId, settingsOpen, focusSelectedPanel])

  const openFileLink = async (id: string, raw: string, gitPath = false) => {
    const request = ++fileRequest.current
    const tab = tabOfPane(id)
    const profileId = (tab && paneGeoms[tab]?.find(p => p.id === id)?.profileId) ??
      tabs.find(t => t.id === tab)?.profileId
    if (settings.connections.some(c => c.id === profileId)) {
      showNotice(tr('SSH 会话中的路径无法在本机预览'))
      return
    }
    if (!hostSnap.panels.some(p => p.builtin && p.pluginId === 'files')) {
      showNotice(tr('请在设置中启用内置文件面板'))
      return
    }
    const path = gitPath ? raw : await api.resolveFileLink(id, raw).catch(() => undefined)
    if (request !== fileRequest.current || activeRef.current !== tab || settingsOpenRef.current) return
    if (!path) {
      showNotice(tr('无法解析本机文件路径'))
      return
    }
    setPendingFile({ path })
    setActivePanel_('files')
    setPluginPanelOpen(true)
  }

  // The first click may have to wait for a permission decision and a lazy iframe.
  // Discard it if the user closes the panel or chooses another plugin.
  const filesState = hostSnap.runtime.files?.state
  useEffect(() => {
    if (!pendingFile) return
    if (pluginPanelOpen && !settingsOpen && panelId === 'files') {
      if (filesState === 'prompt' || filesState === 'idle' || filesState === 'loading') return
      if (filesState !== 'running' || !revealInFiles(pendingFile.path)) {
        showNotice(tr('无法预览，请检查内置文件面板及其读取权限'))
      }
    }
    setPendingFile(null)
  }, [pendingFile, pluginPanelOpen, settingsOpen, panelId, filesState, showNotice])

  // 侧栏树拖拽落点执行（不变量仍由本组件单点维护）：
  // 组头落点 = 入组（固定标签永不入组、同组无意义，静默忽略）；标签行落点 =
  // 同父（固定态与分组都相同）重排；分组标签落到未分组行 = 出组后插到目标旁
  //（单次数组操作完成，避免两次 setTabs 之间索引漂移）
  const sidebarDrop = (fromId: string, target: SideDropTarget) => {
    const ts = tabsRef.current
    const from = ts.find((t) => t.id === fromId)
    if (!from) return
    if (target.kind === 'group') {
      if (from.pinned || from.groupId === target.groupId) return
      moveToGroup(fromId, target.groupId)
      return
    }
    const to = ts.find((t) => t.id === target.id)
    if (!to || to.id === fromId) return
    if (from.pinned === to.pinned && from.groupId === to.groupId) {
      reorder(ts.findIndex((t) => t.id === fromId), ts.findIndex((t) => t.id === to.id))
      return
    }
    // 其余组合（未分组入组行走菜单/拖组头、固定↔未固定交叉）静默忽略
    if (!from.groupId || to.groupId || from.pinned !== to.pinned) return
    const { list, tab, insertAt } = takeTabOut(ts, fromId)
    const cleared = [...list.slice(0, insertAt), { ...tab, groupId: undefined }, ...list.slice(insertAt)]
    const src = cleared.findIndex((t) => t.id === fromId)
    const dst = cleared.findIndex((t) => t.id === to.id)
    if (src < 0 || dst < 0) return
    const next = [...cleared]
    const [moved] = next.splice(src, 1)
    next.splice(dst, 0, moved)
    setTabs(next)
    pruneGroups(next)
  }

  const locked = (id: string) => !!paneGeomsRef.current[tabOfPane(id) ?? id]?.find((p) => p.id === id)?.readOnly
  const targetIds = (paneId: string) => locked(paneId) ? [] : settingsRef.current.groupBroadcast
    ? inputTargets(paneId, tabsRef.current, paneGeomsRef.current, activePanesRef.current, broadcastRef.current).filter((id) => !locked(id))
    : [paneId]

  const sendInput = (paneId: string, data: string) => {
    for (const target of targetIds(paneId)) api.write(target, data)
  }

  const pasteText = (source: string, raw: string) => {
    // 不允许粘贴内容自行终止 bracketed paste 或注入控制按键。
    const text = raw.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '')
    if (!text || disconnected.current || choiceRef.current || !terms.current.has(source)) return
    const targets = targetIds(source).filter((id) => terms.current.has(id) && !exitedRef.current.has(tabOfPane(id) ?? id))
    if (!targets.includes(source)) return
    if (targets.length > 1 || (settingsRef.current.confirmMultiline && (/[\r\n]/.test(text) || text.length > 4096))) {
      setPaste({ source, text, targets })
    } else deliver(text, targets, terms.current)
  }

  const finishPaste = (ids: string[]) => {
    setPaste(null)
    if (paste && ids.length) {
      const current = targetIds(paste.source)
      if (!disconnected.current && resolveActiveTermId() === paste.source &&
          ids.every((id) => current.includes(id) && terms.current.has(id) && !exitedRef.current.has(tabOfPane(id) ?? id))) {
        deliver(paste.text, ids, terms.current)
      } else setCreateError(tr('粘贴目标已变化，已取消发送'))
    }
    focusActiveTerm()
  }

  const renameGroup = (gid: string, name: string) => {
    setGroups((gs) => gs.map((g) => (g.id === gid ? { ...g, name } : g)))
  }

  const setGroupColor = (gid: string, color: string) => {
    setGroups((gs) => gs.map((g) => (g.id === gid ? { ...g, color } : g)))
  }

  const toggleGroupCollapse = (gid: string) => {
    setGroups((gs) => gs.map((g) => (g.id === gid ? { ...g, collapsed: !g.collapsed } : g)))
  }

  // 激活标签：切入折叠组的成员时自动展开该组（点选与 Ctrl+Tab 共用）。
  // 焦点：切换场景（含真实点击标签——.tab 不可聚焦，点击会把焦点甩到 body）
  // 由 [activeId] effect 在渲染后聚焦新终端；点已激活的标签没有状态变化，
  // effect 不会重跑，这里同步聚焦（此刻终端可见，focus() 立即生效）
  const reopen = async (item?: ClosedTab) => {
    if (!item) return
    setTool(null)
    const shells = profilesRef.current.filter((p) => p.available !== false && !p.args?.length &&
      /^(bash|fish|zsh|sh|dash)$/.test(p.command?.split('/').at(-1) ?? ''))
    const shell = shells.find((p) => p.id === item.profileId) ?? shells[0]
    if (!shell) return setCreateError(tr('请先配置可用的本地 Shell'))
    const tab = await newTab(shell.id, item.cwd)
    if (tab) setClosedTabs((prev) => prev.filter((t) => t !== item))
  }

  const registerTerminal = (id: string, t: Terminal | null) => {
    if (t) {
      selectUnicode(t, settingsRef.current.graphemes)
      terms.current.set(id, t)
      replaying.current.add(id)
      const tab = tabOfPane(id) ?? id
      attachStatus(id, tab, t, () => tab !== activeRef.current || !document.hasFocus())
      // 会话恢复的标签：挂载即拉屏幕回放（capture-pane 快照 + 光标定位序列）。
      // 新建标签 replayTerm 返回空串，多一次往返无副作用。回放落定后冲刷早期
      // 缓冲——capture 已含此前内容，先写快照再写其后到达的实时输出，顺序不乱
      void api
        .replayTerm(id)
        .then((text) => {
          if (terms.current.get(id) !== t) return
          const hit = pendingHit.current
          if (hit?.pane === id) pendingHit.current = undefined
          if (text) t.write(text, () => {
            if (hit?.pane === id && terms.current.get(id) === t && activeRef.current === hit.tab) highlightHit(t, hit)
          })
        })
        .catch((e) => console.error('[term] replay failed:', e))
        .finally(() => {
          if (terms.current.get(id) !== t) return
          replaying.current.delete(id)
          const buf = earlyData.current.get(id)
          if (buf) {
            for (const d of buf) t.write(d)
            earlyData.current.delete(id)
          }
        })
    } else {
      if (dormantIds.current.has(id)) api.snooze(id)
      releaseHold(id)
      detachStatus(id)
      const closing = terms.current.get(id)
      if (closing) terminalWrites.stop(closing)
      terms.current.delete(id)
      replaying.current.delete(id)
      earlyData.current.delete(id)
    }
  }

  // 右键菜单动作：目标始终是当前活跃终端（可见的活跃 pane；右键前的 mousedown
  // 已把该 pane 切成活跃）。点击菜单项会把 DOM 焦点从 xterm 的 textarea 挪走
  // （原生 Menu 无此问题），动作完成后必须把焦点还给终端，否则后续按键全部丢失
  const openTermContextMenu = (x: number, y: number) => {
    setCtxMenu({
      x,
      y,
      canCopy: !!terms.current.get(resolveActiveTermId())?.hasSelection(),
      termId: resolveActiveTermId()
    })
    // 后台重探不阻塞菜单：本次用缓存渲染，下次打开即吸收新装条目
    refreshAgents()
  }

  // 「启动 AI Agent」子菜单条目：可见（未隐藏且已安装）agent + 内置/自定义分隔 +
  // 「管理…」入口；一个都没有时灰显提示占位。点击 = 在右键目标 pane 的当前
  // 目录（打开菜单瞬间冻结的 termId）开新标签启动
  const buildAgentMenuChildren = (): MenuEntry[] => {
    const hidden = new Set(settings.hiddenAgents)
    const visible = agents.filter((a) => a.available && !hidden.has(a.id))
    const manage: MenuEntry = {
      key: 'agent-manage',
      label: tr('管理 AI Agent…'),
      icon: <GearIcon size={15} />,
      action: () => {
        setCtxMenu(null)
        setSettingsSection('agents')
        setSettingsOpen(true)
      }
    }
    if (!visible.length) {
      return [
        { key: 'agent-none', label: tr('未检测到已安装的 AI Agent CLI'), disabled: true },
        { key: 'sep-agent-manage', sep: true },
        manage
      ]
    }
    const out: MenuEntry[] = visible.map((a) => ({
      key: `agent-${a.id}`,
      label: a.name,
      icon: <span className="ctx-mono">{agentMono(a.name)}</span>,
      action: () => {
        const from = ctxMenu?.termId
        void launchAgent(a.id, from ? { fromTermId: from } : undefined)
      }
    }))
    // 内置与自定义两组都有才加分隔
    if (visible.some((a) => a.builtIn) && visible.some((a) => !a.builtIn)) {
      out.push({ key: 'sep-agent-custom', sep: true })
    }
    out.push({ key: 'sep-agent-manage', sep: true }, manage)
    return out
  }

  const { releaseHold, follow, toggleHold, protect, readingActions } = useTerminalReading({
    terms, paused, setPaused, locked, setCreateError, focusActiveTerm, arrange
  })
  useEffect(() => {
    let size = 0
    let timer: ReturnType<typeof setTimeout>
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey || e.altKey || e.shiftKey || !e.deltaY || !(e.target instanceof Element) || !e.target.closest('.term-pane')) return
      e.preventDefault()
      e.stopPropagation()
      size = Math.min(48, Math.max(8, (size || settingsRef.current.fontSize) - Math.sign(e.deltaY)))
      clearTimeout(timer)
      timer = setTimeout(() => { applySettings({ fontSize: size }); size = 0 }, 70)
    }
    window.addEventListener('wheel', wheel, { passive: false, capture: true })
    return () => { clearTimeout(timer); window.removeEventListener('wheel', wheel, true) }
  }, [applySettings])

  const copySelection = () => {
    const t = terms.current.get(resolveActiveTermId())
    if (t?.hasSelection()) api.writeClipboard(t.getSelection())
    focusActiveTerm()
  }

  const pasteClipboard = (primary = false) => {
    const target = terms.current.get(resolveActiveTermId())
    focusActiveTerm()
    void api.readClipboard(primary ? 'selection' : undefined).then((text) => {
      if (text && target && target === terms.current.get(resolveActiveTermId())) pasteText(resolveActiveTermId(), text)
    })
  }

  // 命令面板关闭（Esc/执行命令/点击外部）：焦点还给活跃终端——面板输入框
  // 拿着焦点时终端收不到键盘，与菜单关闭归还焦点同一语义
  const closePalette = () => {
    setPaletteOpen(false)
    const origin = paletteOrigin.current
    paletteOrigin.current = null
    if (!settingsOpen) focusActiveTerm()
    else if (origin?.isConnected && origin.closest('.settings')) origin.focus({ preventScroll: true })
    else document.querySelector<HTMLElement>('.settings')?.focus()
  }

  // 查找框关闭（Esc/×）：匹配装饰随 TermSearch 卸载清理，这里只收状态与
  // 归还终端焦点（palette 关闭同语义）；查询词已由组件实时写进 lastQuery
  const closeTermSearch = () => {
    setSearchOpen(false)
    focusActiveTerm()
  }

  // 设置页(z20 低于查找框 z26)/命令面板打开时收起查找框：层压关系在这里
  // 不可靠，且两者打开时焦点应归各自输入框，不收起会互相纠缠
  useEffect(() => {
    if ((settingsOpen || paletteOpen) && searchOpenRef.current) setSearchOpen(false)
  }, [settingsOpen, paletteOpen])

  const profile = paneGeoms[activeId]?.find((p) => p.id === resolveActiveTermId())?.profileId ?? tabs.find((t) => t.id === activeId)?.profileId ?? ''
  const sshConnection = settings.connections.find((c) => c.id === profile)
  const shortcuts = Object.hasOwn(settings.profileShortcuts, profile) ? settings.profileShortcuts[profile] : settings.shortcuts
  const [directPane, setDirectPane] = useState('')
  const direct = !!focusedId && directPane === focusedId
  useEffect(() => { setDirectPane('') }, [focusedId])
  const toggleDirect = () => { setDirectPane(direct ? '' : focusedId); focusActiveTerm() }
  useShortcuts({
    settings: { ...settings, shortcuts },
    passthrough: direct,
    settingsOpen,
    terminal: () => terms.current.get(resolveActiveTermId()),
    escape: () => { setSettingsOpen(false); setSettingsSection(null); focusActiveTerm() },
    run(action) {
      const id = resolveActiveTermId()
      const term = terms.current.get(id)
      if (/^tab[1-9]$/.test(action)) {
        const tab = tabsRef.current[Number(action.slice(3)) - 1]
        if (tab) activateTab(tab.id)
        return
      }
      switch (action) {
        case 'tabs': setTool('tabs'); break
        case 'recentTab': { const last = previous(); if (last) activateTab(last); break }
        case 'reopen': void reopen(closedTabs[0]); break
        case 'detach': void transfer(id); break
        case 'merge': mergePrevious(); break
        case 'renamePane': setNaming(id); break
        case 'narrower': case 'wider': case 'shorter': case 'taller': {
          const p = paneGeoms[activeId]?.find((p) => p.id === id)
          if (p && !p.zoomed && paneGeoms[activeId].length > 1) api.resizePane(id,
            p.cols + (action === 'wider' ? 3 : action === 'narrower' ? -3 : 0),
            p.rows + (action === 'taller' ? 2 : action === 'shorter' ? -2 : 0))
          break
        }
        case 'newTab': void newTab(); break
        case 'passthrough': toggleDirect(); break
        case 'close': {
          const tab = tabsRef.current.find((t) => t.id === activeRef.current)
          if (tab && paneGeomsRef.current[tab.id]?.length > 1) void closePane(id)
          else if (tab && !tab.pinned) closeTab(tab.id)
          break
        }
        case 'splitH': case 'splitV': void doSplit(action === 'splitH' ? 'h' : 'v'); break
        case 'zoom': zoomToggle(); break
        case 'tile': void arrange('tiled'); break
        case 'swapLeft': cyclePane('left', true); break
        case 'swapRight': cyclePane('right', true); break
        case 'swapUp': cyclePane('up', true); break
        case 'swapDown': cyclePane('down', true); break
        case 'left': case 'right': case 'up': case 'down': cyclePane(action); break
        case 'prev': case 'next': cycleTab(action === 'prev' ? -1 : 1); break
        case 'quit': api.quitAll(); break
        case 'sidebar': toggleSidebar(); break
        case 'plugins': togglePluginPanel(); break
        case 'palette':
          if (paletteOpen) closePalette()
          else {
            paletteOrigin.current = document.activeElement as HTMLElement | null
            setPaletteOpen(true)
          }
          break
        case 'settings':
          setSettingsSection(null)
          setSettingsOpen((o) => !o)
          if (settingsOpenRef.current) focusActiveTerm()
          break
        case 'search':
          if (searchOpenRef.current) document.querySelector<HTMLInputElement>('.term-search-input')?.select()
          else setSearchOpen(true)
          break
        case 'copy': case 'copyAlt': copySelection(); break
        case 'paste': case 'primary': pasteClipboard(action === 'primary'); break
        case 'bottom': follow(id); break
        case 'earlier': case 'later': {
          if (!term || term.buffer.active.type !== 'normal') break
          const line = term.buffer.active.viewportY
          const marks = commandLines(id)
          const target = action === 'earlier' ? marks.reverse().find((n) => n < line) : marks.find((n) => n > line)
          if (target !== undefined) term.scrollToLine(target)
          else if (action === 'later') term.scrollToBottom()
          break
        }
        case 'global': case 'workspaces': case 'history': setTool(action); break
      }
    }
  })

  // E2E 驱动（仅当主进程调用 __e2eStart 时激活）；__E2E__ 在 dist 打包时被
  // define 成 false，rollup 把钩子从产物中摇掉（见 shared/globals.d.ts）
  useEffect(() => {
    if (__E2E__) {
      setupE2E({
        getProfiles: () => profilesRef.current,
        createTab: newTab,
        terms,
        getTabs: () => tabsRef.current,
        getGroups: () => groupsRef.current,
        getRenamed: () => [...renamed.current],
        getExited: () => [...exitedRef.current],
        getBroadcast: () => [...broadcastRef.current],
        getSidebarVisible: () => settingsRef.current.sidebarVisible,
        togglePluginPanel,
        closeTab,
        openBackground: () => setBgOpen(true),
        pluginPanelDom: () => {
          const sec = document.querySelector('.plugin-panel')
          const body = document.querySelector('.plugin-panel-body')
          return {
            exists: !!sec,
            open: !!sec?.classList.contains('open'),
            frames: body ? body.querySelectorAll('iframe').length : 0
          }
        }
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 广播警示徽标：活跃标签处于广播中的组时，内容区右上角常驻提示——误向
  // 多台机器输入（密码/rm）代价极高，键盘落点必须时刻可见
  const activeGid = tabs.find((t) => t.id === activeId)?.groupId
  const showStatus = !!activeId && settings.statusBar && (settings.statusDirectory || settings.statusGit || settings.statusTask)
  const broadcastTargets =
    activeGid && settings.groupBroadcast && broadcastGroups.has(activeGid)
      ? tabs.filter((t) => t.groupId === activeGid).length
      : 0

  const shortcutContext = useMemo(() => ({ keys: shortcuts, open: setTool }), [shortcuts])
  const gpuTabs = new Set([...gpuPanes].map((id) => tabOfPane(id)))
  const paneEvents = {
    shellTitle: usePaneEvent(shellTitle),
    registerTerminal: usePaneEvent(registerTerminal),
    openTermContextMenu: usePaneEvent(openTermContextMenu),
    sendInput: usePaneEvent(sendInput),
    openFileLink: usePaneEvent(openFileLink),
    pasteText: usePaneEvent(pasteText),
    focusPane: usePaneEvent(focusPane),
    swapPanes: usePaneEvent(swapPanes),
    transfer: usePaneEvent(transfer),
    mergeTab: usePaneEvent(mergeTab)
  }

  return (
    <ShortcutContext.Provider value={shortcutContext}>
    <div className="app">
      {/* 分组侧栏与标签栏互斥呈现（同一份数据的两个视图），避免双份信息占空间 */}
      {settings.sidebarVisible && (
        <Sidebar
          directories={tabDirectories}
          sleeping={dormant}
          tabs={tabs}
          activeId={activeId}
          profiles={allProfiles}
          exited={exited}
          defaultProfileId={defaultProfileId}
          groups={groups}
          broadcastEnabled={settings.groupBroadcast}
          broadcastGroups={broadcastGroups}
          onSelect={activateTab}
          onClose={closeTab}
          onRename={renameTab}
          onRenameEnd={(id) => terms.current.get(activePaneOf(id))?.focus()}
          onNewTab={(pid) => void newTab(pid)}
          onOpenSettings={() => setSettingsOpen(true)}
          onOpenBackground={() => setBgOpen(true)}
          onRefreshProfiles={refreshProfiles}
          onToggleSidebar={toggleSidebar}
          onDrop={sidebarDrop}
          onTogglePin={togglePin}
          onGroupNew={addToNewGroup}
          onGroupMove={moveToGroup}
          onGroupLeave={removeFromGroup}
          onGroupRename={renameGroup}
          onGroupColor={setGroupColor}
          onGroupDissolve={dissolveGroup}
          onGroupBroadcast={toggleGroupBroadcast}
          onGroupToggle={toggleGroupCollapse}
          onGroupRenameEnd={focusActiveTerm}
          onMenuClose={focusActiveTerm}
        />
      )}
      <div className="app-body">
        {!settings.sidebarVisible && (
          <TabBar
            sleeping={dormant}
            preview={settings.tabPreview ? (id) => {
              const t = terms.current.get(activePaneOf(id))
              return t && !exited.has(id) ? transcript(t, true) : ''
            } : undefined}
            directories={tabDirectories}
            tabs={tabs}
            activeId={activeId}
            profiles={allProfiles}
            exited={exited}
            defaultProfileId={defaultProfileId}
            groups={groups}
            broadcastEnabled={settings.groupBroadcast}
            broadcastGroups={broadcastGroups}
            onSelect={activateTab}
            onClose={closeTab}
            onRename={renameTab}
            onRenameEnd={(id) => terms.current.get(activePaneOf(id))?.focus()}
            onReorder={reorder}
            onNewTab={(pid) => void newTab(pid)}
            onOpenSettings={() => setSettingsOpen(true)}
            onOpenBackground={() => setBgOpen(true)}
            onRefreshProfiles={refreshProfiles}
            onToggleSidebar={toggleSidebar}
            onTogglePluginPanel={togglePluginPanel}
            onTogglePin={togglePin}
            onGroupNew={addToNewGroup}
            onGroupMove={moveToGroup}
            onGroupLeave={removeFromGroup}
            onGroupRename={renameGroup}
            onGroupColor={setGroupColor}
            onGroupDissolve={dissolveGroup}
            onGroupBroadcast={toggleGroupBroadcast}
            onGroupToggle={toggleGroupCollapse}
            // 组头重命名提交/取消后归还焦点（同标签重命名：焦点丢失会漏按键进终端）
            onGroupRenameEnd={focusActiveTerm}
            // 标签/组右键菜单任意关闭（动作执行、点击外部、Escape）后把焦点还给活跃终端
            onMenuClose={focusActiveTerm}
          />
        )}
        {notice && !choice && <div className="recovery-notice" data-recovery>{tr('上次会话中断，已重连 ')}{interruption?.attached}{tr(' 个标签')}<button onClick={() => { setNotice(false); setTool('workspaces') }}>{tr('查看恢复中心')}</button>
          <button onClick={() => { setNotice(false); focusActiveTerm() }}>{tr('关闭')}</button>
        </div>}
        {sshConnection && !settingsOpen && connection === 'ready' && <div className="recovery-notice" data-ssh-state>
          SSH · {sshConnection.name} · {exited.has(activeId) ? tr('会话已结束') : tr('客户端运行中')}
          {exited.has(activeId) && <button onClick={() => void newTab(sshConnection.id)}>{tr('在新标签重连')}</button>}
        </div>}
        <div className="content">
          {tabs.map((t) => dormant.has(t.id) ? null : (
            <PaneLayout
              key={t.id}
              language={language}
              tabId={t.id}
              visible={t.id === activeId}
              panes={paneGeoms[t.id] ?? emptyPanes}
              activePaneId={activePaneOf(t.id)}
              fontFamily={settings.fontFamily}
              fontSize={settings.fontSize}
              scrollback={budget(t.id)}
              gpuPanes={gpuTabs.has(t.id) ? gpuPanes : noGpu}
              osc52={settings.osc52Copy}
              scheme={scheme}
              onTitle={paneEvents.shellTitle}
              onTerminal={paneEvents.registerTerminal}
              gpuOnDemand={settings.gpuOnDemand}
              onContextMenu={paneEvents.openTermContextMenu}
              onInput={paneEvents.sendInput}
              onFileLink={paneEvents.openFileLink}
              onPasteText={paneEvents.pasteText}
              onPaneFocus={paneEvents.focusPane}
              onSwap={paneEvents.swapPanes}
              names={paneNames}
              onDetach={paneEvents.transfer}
              onMerge={paneEvents.mergeTab}
            />
          ))}
          {(locked(focusedId) || paused.has(focusedId)) && <div className="reader-actions">
            {locked(focusedId) && <button onClick={() => protect(focusedId)}>{tr('只读 · 解除')}</button>}
            {paused.has(focusedId) && <button onClick={() => toggleHold(focusedId)}>{tr('已暂停跟随 · 回到底部')}</button>}
          </div>}
          {direct && <button className="direct-keys" onClick={toggleDirect}>{tr('快捷键透传中 · 点击退出 ')}{combo(shortcuts, 'passthrough')}
          </button>}
          {connection !== 'ready' && (
            <div className="connection-notice" role="status">
              {connection === 'connecting' ? tr('正在重连 tmux，已暂停输入…') : <>{tr('连接中断，任务可能仍在运行。已暂停输入，将自动重试。')}<button className="perm-btn" onClick={() => { api.retryConnection(); focusActiveTerm() }}>{tr('立即重连')}</button>
              </>}
            </div>
          )}
          {broadcastTargets > 1 && (
            <div className="broadcast-badge" role="status" title={tr('关闭广播：组头广播开关或组右键菜单')}>{tr('⩕ 广播输入中 · 本组 ')}{broadcastTargets}{tr(' 个终端同步接收')}<button onClick={() => {
                toggleGroupBroadcast(activeGid!)
                pauseBroadcast(activeGid!)
                focusActiveTerm()
              }}>{tr('暂停广播')}</button>
            </div>
          )}
          {activeGid && activeGid === pausedGroup && !broadcastGroups.has(activeGid) && (
            <div className="broadcast-badge" role="status">{tr('广播已暂停')}<button onClick={() => { toggleGroupBroadcast(activeGid); focusActiveTerm() }}>{tr('恢复广播')}</button>
              <button onClick={() => { pauseBroadcast(''); focusActiveTerm() }}>{tr('关闭')}</button>
            </div>
          )}
          {searchOpen && (
            <TermSearch
              activeId={resolveActiveTermId()}
              getAddon={searchAddon}
              dark={dark}
              queryMem={lastQuery}
              initialQuery={lastQuery.current}
              onClose={closeTermSearch}
            />
          )}
          {pluginNotice && !createError && <div role="status" className="plugin-notice">{pluginNotice}</div>}
          {createError && connection === 'ready' && <div className="create-error" role="alert">
            <span>{createError}</span>
            <button aria-label={tr('关闭')} onClick={() => { setCreateError(''); if (!settingsOpen) focusActiveTerm() }}>×</button>
          </div>}
          {settingsOpen && (
            <Suspense fallback={<PendingDialog close={() => { setSettingsOpen(false); focusActiveTerm() }} />}>
            <SettingsPage
              settings={draft}
              profiles={allProfiles}
              themes={themeDefs}
              pluginInfos={pluginInfos}
              initialHit={settingHit}
              initialSection={settingsSection === 'search' ? undefined : settingsSection ?? undefined}
              focusSearch={settingsSection === 'search'}
              scheme={draft === settings ? scheme : pickScheme(themeDefs, resolveDark(draft.theme), draft)}
              saveState={saveState}
              onRetry={() => {
                const patch = writer.failedPatch()
                if (patch) applySettings(patch)
              }}
              onDismiss={writer.dismiss}
              saveConnections={async (connections) => {
                await writer.save({ connections })
                refreshProfiles()
              }}
              connect={(id) => { setSettingsSection(null); void newTab(id) }}
              onPluginsChanged={refreshProfiles}
              runtime={hostSnap.runtime}
              onOpenPlugin={id=>{setSettingsOpen(false);setSettingsSection(null);setActivePanel_(id);setPluginPanelOpen(true)}}
              onChange={applySettings}
              onClose={() => {
                setSettingsOpen(false)
                setSettingsSection(null)
                // × 关闭与 Esc 同语义：归还焦点到活跃终端（防 body 吞键盘）
                focusActiveTerm()
              }}
            />
            </Suspense>
          )}
        </div>
        <PluginStatusBar onAction={() => { if (!settingsOpenRef.current) focusActiveTerm() }}>
          {showStatus && <TerminalStatus directory={updateTabDirectory} key={resolveActiveTermId()} tab={activeId} id={resolveActiveTermId()}
            settings={settings} unavailable={connection !== 'ready' ? tr('连接中断') : exited.has(activeId) ? tr('已退出') : ''} />}
        </PluginStatusBar>
      </div>
      {/* 插件面板（panel 型代码插件的可见宿主）：常驻渲染（只要还有面板帧），
          开合走 CSS——卸载会连带销毁 iframe realm。body 的子节点由 pluginHost
          命令式管理（面板帧），React 不碰 */}
      <PluginPanel
        open={pluginPanelOpen&&!settingsOpen}
        panels={hostSnap.panels}
        runtime={hostSnap.runtime}
        onManage={()=>{setSettingsSection('plugins');setSettingsOpen(true)}}
        activePanelId={activePanel}
        bodyRef={pluginPanelBodyRef}
        onSelect={selectPluginPanel}
        onClose={() => {
          setPluginPanelOpen(false)
          focusActiveTerm()
        }}
      />
      {/* 限定按键捕获时的查询范围，避免每次按键都遍历所有 xterm 单元格。 */}
      <div id="app-dialogs" style={{ display: 'contents' }}>
      {/* Tier 2 权限批准弹窗：不抢终端焦点，可通过 F6 进入。
          key 按声明快照强制重建——弹窗内的防双击 ref 不跨插件复用 */}
      {permPrompts.length > 0 && permPrompts[0] && (
        <PluginPermissionModal key={permPrompts[0].requestId} prompt={permPrompts[0]} onDecide={decidePerm} />
      )}
      {naming && <div className="perm-overlay utility-overlay" data-dialog="pane-name"
        onMouseDown={(e) => { if (e.target === e.currentTarget) { setNaming(''); focusActiveTerm() } }}>
        <form className="perm-card utility-card" onSubmit={(e) => {
          e.preventDefault()
          const name = String(new FormData(e.currentTarget).get('caption')).trim()
          api.namePane(naming, name)
          setPaneNames((prev) => ({ ...prev, [naming]: name }))
          setNaming('')
          focusActiveTerm()
        }}>
          <div className="perm-title">{tr('分屏名称')}</div>
          <div className="utility-row">
            <input name="caption" autoFocus maxLength={40} placeholder={tr('留空清除')} defaultValue={paneNames[naming]}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing) return
                if (e.key === 'Escape') { setNaming(''); focusActiveTerm() }
                if (e.key === 'Enter') { e.preventDefault(); e.currentTarget.form?.requestSubmit() }
              }} />
            <button className="perm-btn">{tr('保存')}</button>
          </div>
        </form>
      </div>}
      {tool === 'resources' && <Resources tabs={tabs} asleep={dormant} close={() => { setTool(null); focusActiveTerm() }}
        open={(id) => {
          setTool(null)
          const tab = tabOfPane(id)
          if (!tab) return
          activateTab(tab)
          focusPane(id)
          requestAnimationFrame(() => terms.current.get(id)?.focus())
        }} />}
      <Suspense fallback={<PendingDialog close={() => { setClosedLayout(undefined); setTool(null); focusActiveTerm() }} />}>
      {tool === 'tabs' && <TabPicker tabs={tabs} directories={tabDirectories} recent={recentIds.current} groups={groups} activeId={activeId}
        closed={closedTabs} layout={(item) => { setClosedLayout(item); setTool('workspaces') }} close={() => {
          setTool(null)
          if (settingsOpen) document.querySelector<HTMLElement>('.settings')?.focus()
          else focusActiveTerm()
        }}
        open={(id) => { setTool(null); activateTab(id) }} reopen={reopen} />}
      {tool === 'history' && <CommandHistory id={resolveActiveTermId()} days={settings.historyDays} enabled={settings.commandHistory}
        change={(commandHistory) => applySettings({ commandHistory })}
        insert={(id, text) => {
          const term = terms.current.get(id)
          if (!term || locked(id) || disconnected.current || resolveActiveTermId() !== id || exitedRef.current.has(activeRef.current) ||
            term.buffer.active.type !== 'normal' || replaying.current.has(id)) return false
          deliver(text, [id], terms.current)
          return true
        }}
        close={() => { setTool(null); focusActiveTerm() }} />}
      {tool === 'global' && <GlobalSearch tabs={tabs} terms={terms.current}
        close={() => { setTool(null); focusActiveTerm() }}
        jump={(hit, restored) => {
          if (restored) {
            pendingHit.current = hit
            adoptUnparked([restored])
          }
          setTool(null)
          activateTab(hit.tab)
          requestAnimationFrame(() => {
            if (activeDialog() || activeRef.current !== hit.tab) return
            focusPane(hit.pane)
            const t = terms.current.get(hit.pane)
            t?.focus()
            if (t && !restored) highlightHit(t, hit)
          })
        }} />}
      {tool === 'workspaces' && <Workspaces initial={closedLayout} tabs={tabs} groups={groups} settings={settings}
        active={activeId} renamed={renamed.current} apply={applySettings}
        names={paneNames} interrupted={interruption}
        showBackground={() => { setClosedLayout(undefined); setTool(null); setBgOpen(true) }}
        showClosed={() => { setClosedLayout(undefined); setTool('tabs') }}
        adopt={(items, active, panes, names) => {
          setPaneNames((prev) => ({ ...prev, ...names }))
          adoptUnparked(items)
          setActivePanes((prev) => ({ ...prev, ...panes }))
          if (active) setActiveId(active)
        }}
        close={() => { setClosedLayout(undefined); setTool(null); focusActiveTerm() }} />}
      </Suspense>
      {paste && !choice && <PastePrompt paste={paste} finish={finishPaste}
        names={paste.targets.map((id) => {
          const tabId = tabOfPane(id)
          const index = tabs.findIndex((t) => t.id === tabId)
          if (index < 0 || !tabId) return tr('已关闭')
          const panes = paneGeoms[tabId] ?? []
          const number = panes.findIndex((p) => p.id === id) + 1
          return `${index + 1}. ${tabs[index].title}` + (panes.length > 1 ? tr(' · 分屏 {0}', number) : '')
        })} />}
      {choice?.type === 'tab' && (
        <SessionPrompt
          kind="tab"
          pane={!!choice.pane}
          title={tabs.find((t) => t.id === choice.id)?.title || tr('终端')}
          onCancel={() => { setChoice(null); focusActiveTerm() }}
          onKill={() => {
            const id = choice.id
            setChoice(null)
            if (choice.pane) void closePane(choice.pane, true)
            else killTab(id)
          }}
          onPark={() => parkTab(choice.id)}
        />
      )}
      {choice?.type === 'quit' && (
        <SessionPrompt
          kind="quit"
          onCancel={() => {
            setChoice(null)
            void api.quitChoice('cancel')
            focusActiveTerm()
          }}
          onAll={() => {
            setChoice(null)
            syncSession()
            void api.quitChoice('all')
          }}
          onPark={() => {
            setChoice(null)
            syncSession()
            void api.quitChoice('park')
          }}
          onIdle={() => {
            setChoice(null)
            void api.quitChoice('idle').then(removeTabs)
          }}
        />
      )}
      {choice?.type === 'boot' && (
        <SessionPrompt
          kind="boot"
          onYes={() => {
            void api.unparkAll().then((items) => {
              adoptUnparked(items)
              finishBoot(false)
              if (!tabsRef.current.length) void newTab()
            })
          }}
          onNo={() => {
            void api.dismissRestorePrompt().then(() => finishBoot(true))
          }}
        />
      )}
      {bgOpen && (
        <Suspense fallback={<PendingDialog close={() => { setBgOpen(false); focusActiveTerm() }} />}>
          <BackgroundList onClose={() => { setBgOpen(false); focusActiveTerm() }} onRestored={adoptUnparked} />
        </Suspense>
      )}
      </div>
      {ctxMenu && (
        <ContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          onClose={() => setCtxMenu(null)}
          items={[
            {
              key: 'copy',
              label: tr('复制'),
              shortcut: combo(shortcuts, 'copy'),
              icon: CopyIcon,
              disabled: !ctxMenu.canCopy,
              action: copySelection
            },
            {
              key: 'paste',
              label: tr('粘贴'),
              shortcut: combo(shortcuts, 'paste'),
              icon: PasteIcon,
              action: () => pasteClipboard()
            },
            { key: 'reading', label: tr('阅读与日志'), children: readingActions(ctxMenu.termId) },
            { key: 'sep-split', sep: true },
            {
              key: 'term-split-h',
              label: tr('向右分屏'),
              shortcut: combo(shortcuts, 'splitH'),
              icon: SplitHIcon,
              action: () => void doSplit('h')
            },
            {
              key: 'term-split-v',
              label: tr('向下分屏'),
              shortcut: combo(shortcuts, 'splitV'),
              icon: SplitVIcon,
              action: () => void doSplit('v')
            },
            {
              key: 'term-zoom',
              // 菜单打开时按当前 zoom 态翻转文案（toggle 语义）
              label: (paneGeomsRef.current[activeRef.current] ?? []).some((p) => p.zoomed)
                ? tr('退出窗格放大')
                : tr('放大窗格'),
              shortcut: combo(shortcuts, 'zoom'),
              icon: MaximizeIcon,
              // 单 pane 满铺与放大无差别，不提供动作
              disabled: (paneGeomsRef.current[activeRef.current]?.length ?? 1) < 2,
              action: zoomToggle
            },
            {
              key: 'term-tile',
              label: tr('均匀平铺分屏'),
              shortcut: combo(shortcuts, 'tile'),
              disabled: (paneGeomsRef.current[activeRef.current]?.length ?? 1) < 2,
              action: () => void arrange('tiled')
            },
            {
              key: 'term-close-pane',
              danger: true,
              label: tr('关闭窗格'),
              shortcut: combo(shortcuts, 'close'),
              icon: XIcon,
              // 单 pane 时关闭=关标签，语义已有更明确的入口（× / 关闭标签页）
              disabled: (paneGeomsRef.current[activeRef.current]?.length ?? 1) < 2,
              action: () => closePane(resolveActiveTermId())
            },
            { key: 'sep-agents', sep: true },
            {
              key: 'agent-menu',
              label: tr('启动 AI Agent'),
              icon: BotIcon,
              children: buildAgentMenuChildren()
            }
          ]}
        />
      )}
      {paletteOpen && (
        <Suspense fallback={<PendingDialog close={closePalette} />}>
        <CommandPalette
          commands={[...buildCommands({
            tabs,
            groups,
            activeId,
            profiles: allProfiles,
            settings: { ...settings, shortcuts },
            broadcastGroups,
            activePaneCount: paneGeoms[activeId]?.length ?? 1,
            paneZoomed: (paneGeoms[activeId] ?? []).some((p) => p.zoomed),
            handlers: {
              newTab: (pid) => void newTab(pid),
              togglePin,
              closeTab,
              activateTab,
              addToNewGroup,
              removeFromGroup,
              toggleGroupBroadcast,
              toggleSidebar,
              togglePluginPanel,
              openSettings: () => setSettingsOpen(true),
              setTheme: (theme) => applySettings({ theme }),
              quitAll: () => api.quitAll(),
              splitPane: (dir) => void doSplit(dir),
              closePane: () => closePane(resolveActiveTermId()),
              toggleZoomPane: zoomToggle
            }
          }),
            ...readingActions(focusedId),
            {
              key: 'find-setting', label: tr('设置搜索'), keywords: 'find setting preferences 搜索设置',
              action: () => {
                if (settingsOpen) document.querySelector<HTMLInputElement>('.settings-find input')?.focus()
                else { setSettingsSection('search'); setSettingsOpen(true) }
              }
            },
            {key:'plugin-center',label:tr('打开插件中心'),keywords:'plugins extensions 插件',action:()=>{setSettingsSection('plugins');setSettingsOpen(true)}},
            { key: 'ssh-manager', label: tr('SSH 连接管理'), keywords: tr('ssh remote 远程'), action: () => { setSettingsSection('ssh'); setSettingsOpen(true) } },
            { key: 'resources', label: tr('资源监视器'), keywords: 'resources cpu memory', action: () => setTool('resources') },
            { key: 'sleep-tabs', label: tr('立即休眠其他空闲标签'), keywords: 'sleep idle', action: () => void sweep(true) },
            { key: 'global-search', label: tr('全局搜索'), keywords: 'global search', hint: combo(shortcuts, 'global'), action: () => setTool('global') },
            { key: 'history', label: tr('命令历史与收藏'), keywords: 'history favorites', hint: combo(shortcuts, 'history'), action: () => setTool('history') },
            { key: 'passthrough', label: direct ? tr('退出当前窗格快捷键透传') : tr('启用当前窗格快捷键透传'), keywords: 'passthrough keyboard', hint: combo(shortcuts, 'passthrough'), action: toggleDirect },
            { key: 'tile', label: tr('均匀平铺分屏'), keywords: 'tile', hint: combo(shortcuts, 'tile'), action: () => void arrange('tiled') },
            { key: 'tabs', label: tr('搜索标签和最近关闭'), keywords: 'tabs', hint: combo(shortcuts, 'tabs'), action: () => setTool('tabs') },
            { key: 'rename-pane', label: tr('命名分屏'), keywords: 'rename pane', action: () => setNaming(focusedId) },
            { key: 'detach-pane', label: tr('拆出为新标签'), keywords: 'detach', action: () => void transfer(focusedId) },
            { key: 'merge-tab', label: tr('并入上一个标签'), keywords: 'merge', action: mergePrevious },
            { key: 'main-vertical', label: tr('分屏左主右列'), keywords: 'main', action: () => void arrange('main-vertical') },
            { key: 'main-horizontal', label: tr('分屏上主下排'), keywords: 'main', action: () => void arrange('main-horizontal') },
            { key: 'horizontal', label: tr('分屏左右均分'), keywords: 'horizontal', action: () => void arrange('even-horizontal') },
            { key: 'vertical', label: tr('分屏上下均分'), keywords: 'vertical', action: () => void arrange('even-vertical') },
            { key: 'workspaces', label: tr('保存工作区与恢复中心'), keywords: 'workspace recovery', hint: combo(shortcuts, 'workspaces'), action: () => setTool('workspaces') },
            ...pluginCommands, ...hostSnap.commands]}
          activeTitle={tabs.find((t) => t.id === activeId)?.title ?? ''}
          onSetting={(hit) => {
            setSettingsSection(null)
            setSettingHit({ ...hit })
            setSettingsOpen(true)
          }}
          onClose={closePalette}
          onRename={(title) => {
            const id = activeRef.current
            if (id && title.trim()) renameTab(id, title)
          }}
        />
        </Suspense>
      )}
    </div>
    </ShortcutContext.Provider>
  )
}
