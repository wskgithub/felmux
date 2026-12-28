import { PluginOutput } from '../../../shared/pluginOutput'
import { activationState, allowedMethod, pluginLabel } from '../../../shared/pluginRuntime'
import type { TerminalScope } from '../../../shared/types'
import { tr, language } from '../../../shared/i18n'
// 代码级插件宿主（L3 Tier 2）：manifest 带 entry 的插件各自跑在一个
// sandbox iframe 里（tmplug://<id>/__tmplug_host__ 合成页，每插件独立 origin），
// 与应用页面跨源隔离——插件碰不到宿主 DOM 与 window.api，唯一通道是本模块
// 挂的 postMessage RPC 桥（方法表封闭，见 buildImpls）。帧内桥实现
// （主进程合成下发）暴露 window.termManager，API 形状与 Tier 1 相同，
// 带返回值的方法异步化。本模块持有全部注册表（命令/主题/状态栏/事件与
// 数据订阅），App 消费快照渲染；跨桥的永远只有数据与 token，回调函数
// 留在插件帧内。
//
// 安全模型（与 README「代码级插件」节一致）：浏览器沙箱 + 逐插件 CSP
//（默认零网络，manifest 声明且用户批准的 origin 才进 connect-src）+
// 声明式权限。卸载语义：插件目录被删（plugins:list 不再出现）→ 注册物
// 即时摘除且 iframe 移除（realm 一并销毁，Tier 2 起插件真正可卸载）；
// 版本号变更 → 重建 iframe 换新 realm 重新执行。

import type {
  AppSettings,
  FsCallShape,
  PluginFsScope,
  PluginInfo,
  TermInfo,
  GitWorkbenchSnapshot,
  SystemSnapshot,
  ThemeDef,
  ThemeOption,
  TmPanelEntry,
  TmPluginEventName,
  TmRuntimeCommandDef,
  TmStatusItem,
  TmStatusbarEntry
} from '../../../shared/types'
import { sanitizeTheme, validColor } from '../../../shared/themes'
import type { PaletteCommand } from '../commands/palette'

export interface PluginHostDeps {
  newTab(profileId?: string, cwd?: string): Promise<TermInfo | undefined>
  activateTab(id: string): void
  insight(id: string, request: string, pane: string, kind: 'git' | 'system'): Promise<GitWorkbenchSnapshot | SystemSnapshot>
  activePane(): string
  previewChange(pane: string, path: string): void
  selection(): string
  showNotice(text: string): void
  getTabs(): TermInfo[]
  getActiveId(): string
  getThemeDefs(): ThemeDef[]
  getSettings(): AppSettings
  applySettings(patch: Partial<AppSettings>): void
  openSettings(): void
  /** 终端写入（直达 tmux，不经广播扇出） */
  writeInput(id: string, data: string): void
  /** 插件 fs 通道（preload → 主进程 pluginFs gate），形状永不 reject */
  pluginFsCall(pluginId: string, op: string, args: unknown[]): Promise<FsCallShape>
  /** 标签活动 pane 的当前工作目录（主进程 tmux 查询） */
  termCwd(id: string): Promise<string | undefined>
  /** 面板关闭请求（panel.close RPC）：收起面板并归还终端焦点 */
  closePluginPanel(pluginId: string): void
  /** 当前配色方案的 ui 键色值（getComputedStyle :root 变量），帧内主题适配 */
  getUiColors(): Record<string, string>
  /** 面板 body 容器（App 常驻渲染的 div；面板帧命令式挂进去，React 不碰其子节点） */
  getPanelBodyEl(): HTMLDivElement | null
}

// 注册表变化的渲染快照（App 持 state，onHostChange 单订阅者）
export interface HostSnapshot {
  commands: PaletteCommand[]
  themes: ThemeDef[]
  runtime: Record<string, { state: string; error?: string; loadMs?: number; listeners?: number }>
  panels: TmPanelEntry[]
}

// 权限批准请求（App 渲染弹窗队列）
export interface PluginPermPrompt {
  requestId: string
  builtin: boolean
  id: string
  name: string
  hosts: string[]
  fs: PluginFsScope[]
  terminal: TerminalScope[]
  legacy: boolean
}

// 防病态插件：单插件注册物上限（与主进程 manifest caps 同文化）
const MAX_CMDS_PER_PLUGIN = 50
const MAX_THEMES_PER_PLUGIN = 20
const MAX_STATUS_PER_PLUGIN = 8
const MAX_EVENT_LISTENERS_PER_PLUGIN = 64
const MAX_DATA_SUBS_PER_PLUGIN = 32
const MAX_WRITE_CHUNK = 16_384

const LOCAL_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const EVENT_NAMES = new Set<string>([
  'task-completed',
  'panel-visibility',
  'tab-created',
  'tab-closed',
  'tab-activated',
  'tab-renamed',
  'language-changed',
  'theme-changed',
  'scheme-changed'
])

// ── 帧桥消息形态（帧 → 宿主）──
interface TmFrameCall {
  __tmplug: 1
  kind: 'call'
  id: number
  method: string
  args: unknown[]
}
interface TmFrameLog {
  __tmplug: 1
  kind: 'log'
  level: string
  message: string
}
type TmFrameMsg = TmFrameCall | TmFrameLog | { kind: 'ready' } | { kind: 'failed'; message: string }

// 宿主 → 帧的消息（reply/event/data/invoke）在 post 处内联构造，不单独建模

interface FrameEntry {
  id: string
  info: PluginInfo
  sleep?: number
  started: number
  loadMs?: number
  timeout: number
  ready: boolean
  frameKey: string
  frame: HTMLIFrameElement
  /** 帧的 origin（`tmplug://<id>`），回执与推送的 targetOrigin */
  origin: string
  impls: Record<string, (...args: unknown[]) => unknown>
  /** 面板型插件：帧挂在 App 的面板 body 容器里（可见 UI），其余挂隐藏容器 */
  panel?: boolean
}

let deps: PluginHostDeps | null = null
let changeCb: ((s: HostSnapshot) => void) | null = null
let msgListenerInstalled = false
let container: HTMLDivElement | null = null
const pluginMeta = new Map<string, { name: string; version?: string; builtin?: boolean }>()
// 已挂载的插件 iframe（id → 帧）；版本号记在 entry 里，变更即重建换 realm
const frames = new Map<string, FrameEntry>()
// 当前激活的面板插件 id（多面板插件时 body 内只显示一个；首挂面板默认激活，
// 移除后顺延到剩余面板，无面板则清空）
let activePanelId: string | null = null

interface CmdEntry {
  pluginId: string
  def: TmRuntimeCommandDef
}
const cmdReg = new Map<string, CmdEntry>() // key = `code:${pid}:${cid}`

interface ThemeEntry {
  pluginId: string
  def: ThemeDef
}
const themeReg = new Map<string, ThemeEntry>() // key = 命名空间化主题 id

interface StatusEntry {
  pluginId: string
  itemId: string
  item: TmStatusItem
}
const statusReg = new Map<string, StatusEntry>() // key = `${pid}:${itemId}`

interface EventSub {
  pluginId: string
  /** 帧内回调的 token 引用（跨桥标识，回调本体留在插件帧里） */
  token: number
  cb: (payload: unknown) => void
}
const eventReg = new Map<TmPluginEventName, EventSub[]>()

interface DataSub {
  output?: PluginOutput
  pluginId: string
  token: number
  cb: (data: string) => void
}
const dataReg = new Map<string, DataSub[]>() // key = 标签 id

let catalog: PluginInfo[] = []
const failures = new Map<string, { key: string; message: string }>()
let visible: string | null = null
const requested = new Set<string>()

function countOwned<T extends { pluginId: string }>(m: Iterable<T>, pid: string): number {
  let n = 0
  for (const e of m) if (e.pluginId === pid) n++
  return n
}

/** 向插件帧推消息（帧可能已被重建/移除，届时静默丢弃） */
function postTo(id: string, msg: unknown): void {
  const f = frames.get(id)
  f?.frame.contentWindow?.postMessage(msg, f.origin)
}

function replyTo(
  src: MessageEventSource | null,
  origin: string,
  rid: number,
  ok: boolean,
  payload: unknown
): void {
  if (!src || !rid) return
  const msg = { __tmplug: 1, kind: 'reply', id: rid, ok } as Record<string, unknown>
  if (ok) msg.result = payload === undefined ? null : payload
  else msg.error = String(payload)
  // MessageEventSource 是联合类型，这里只可能是 Window（帧的 contentWindow）
  ;(src as Window).postMessage(msg, origin)
}

function buildCommandSnapshot(): PaletteCommand[] {
  const out: PaletteCommand[] = []
  for (const { pluginId, def } of cmdReg.values()) {
    out.push({
      key: `code:${pluginId}:${def.id}`,
      label: def.label,
      keywords: def.keywords,
      hint: def.hint,
      action: () => {
        try {
          void Promise.resolve(def.run()).catch((e) =>
            console.error(tr('[plugin-host] 插件 {0} 命令 {1} 执行失败:', pluginId, def.id), e)
          )
        } catch (e) {
          console.error(tr('[plugin-host] 插件 {0} 命令 {1} 执行抛错:', pluginId, def.id), e)
        }
      }
    })
  }
  return out
}

function buildStatusEntries(): TmStatusbarEntry[] {
  const out: TmStatusbarEntry[] = []
  for (const { pluginId, itemId, item } of statusReg.values()) {
    const name = pluginMeta.get(pluginId)?.name ?? pluginId
    out.push({
      key: `${pluginId}:${itemId}`,
      pluginId,
      pluginName: name,
      text: item.text,
      color: item.color,
      tooltip: item.tooltip ? `${name} · ${item.tooltip}` : name,
      clickable: typeof item.onClick === 'function'
    })
  }
  return out
}

// Timers and progress indicators can update from several frames in the same
// tick. Only the footer subscribes, independently of commands and themes.
let statusCallback: ((items: TmStatusbarEntry[]) => void) | undefined
let statusTimer: ReturnType<typeof setTimeout> | undefined

export function onStatusChange(cb: (items: TmStatusbarEntry[]) => void) {
  statusCallback = cb
  cb(buildStatusEntries())
  return () => {
    if (statusCallback === cb) statusCallback = undefined
  }
}

function notifyStatus() {
  if (statusTimer !== undefined || !statusCallback) return
  statusTimer = setTimeout(() => {
    statusTimer = undefined
    statusCallback?.(buildStatusEntries())
  }, 16)
}

function buildPanelEntries(): TmPanelEntry[] {
  return catalog.flatMap((p) =>
    p.panel && !p.disabled
      ? [
          {
            pluginId: p.id,
            builtin: p.builtin,
            name: p.name,
            title: p.panel.title,
            locale: p.locale,
            icon: p.panel.icon
          }
        ]
      : []
  )
}
let themeSnapshot: ThemeDef[] = []
let scheduled = false
function notify() {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    if (!changeCb) return
    // Count subscriptions once per snapshot instead of rescanning both registries for each frame.
    const listeners = new Map<string, number>()
    for (const registry of [eventReg, dataReg]) {
      for (const subs of registry.values()) {
        for (const { pluginId } of subs) listeners.set(pluginId, (listeners.get(pluginId) ?? 0) + 1)
      }
    }
    const runtime: HostSnapshot['runtime'] = Object.create(null)
    for (const p of catalog) {
      const frame = frames.get(p.id)
      const error = failures.get(p.id)?.message
      runtime[p.id] = {
        state: error
          ? 'failed'
          : frame
            ? frame.ready
              ? 'running'
              : 'loading'
            : activationState(p, requested.has(p.id)),
        loadMs: frame?.loadMs,
        listeners: frame ? (listeners.get(p.id) ?? 0) : undefined,
        error
      }
    }
    // A new theme array causes every xterm to reset its palette.
    const themes = [...themeReg.values()].map((e) => e.def)
    if (themes.length !== themeSnapshot.length || themes.some((theme, i) => theme !== themeSnapshot[i])) {
      themeSnapshot = themes
    }
    changeCb({
      commands: buildCommandSnapshot(),
      themes: themeSnapshot,
      panels: buildPanelEntries(),
      runtime
    })
  })
}

function validToken(t: unknown): t is number {
  return typeof t === 'number' && Number.isInteger(t) && t > 0 && t <= 0x7fffffff
}

/**
 * 某插件帧的方法表（RPC 服务端）：帧桥发来的 method 名在此封闭集合内分发，
 * 不经任何 eval。args 已是跨桥数据（函数字段被帧桥剥掉，回调改为 token 引用，
 * 这里重建为向帧推送 invoke/event/data 的桩）
 */
function buildImpls(id: string): Record<string, (...args: unknown[]) => unknown> {
  let preview: ((index: number) => boolean) | undefined
  let lastSample = 0
  const sample = (kind: 'git' | 'system') => {
    const request = frames.get(id)?.info.requestId
    if (!deps || !request || Date.now() - lastSample < 500) throw Error('Please wait')
    lastSample = Date.now()
    const pane = deps.activePane()
    preview = undefined
    return deps.insight(id, request, pane, kind).then(result => {
      if (!('changes' in result)) return result
      const { root, ...info } = result
      // Keep absolute paths in the host. Only allow rows from this frame's
      // latest snapshot, while the same panel and terminal are still active.
      preview = (index) => {
        const path = info.changes?.[index]?.path
        if (!deps || deps.activePane() !== pane || !root?.startsWith('/') || !path ||
            path.startsWith('/') || path.split('/').includes('..') || path.includes('\ufffd')) return false
        deps.previewChange(pane, root.replace(/\/$/, '') + '/' + path)
        return true
      }
      return info
    })
  }
  let notified = 0
  return {
    'insights.git': () => sample('git'),
    'insights.previewChange': (index) =>
      id === 'git-workbench' && visible === id && frames.get(id)?.info.builtin === true &&
      typeof index === 'number' && Number.isInteger(index) && !!preview?.(index),
    'insights.system': () => sample('system'),
    'workspace.active': async () => {
      const active = deps?.getActiveId()
      if (!active || !deps) return
      return { id: active, cwd: await deps.termCwd(active) }
    },
    'editor.selection': () => deps?.selection().slice(0, 65536) ?? '',
    'notifications.show': (text) => {
      if (!deps || typeof text !== 'string' || !text.trim() || Date.now() - notified < 3000) return false
      notified = Date.now()
      deps.showNotice(id + ' · ' + text.slice(0, 180))
      return true
    },
    registerCommand: (w) => {
      if (!deps || typeof w !== 'object' || w === null) return false
      const r = w as Record<string, unknown>
      if (typeof r.id !== 'string' || !LOCAL_ID_RE.test(r.id)) return false
      if (typeof r.label !== 'string' || !r.label.trim()) return false
      if (r.hasRun !== true) return false // 回调留在帧内，这里只认 hasRun 标记
      const cmdId = r.id
      const key = `code:${id}:${cmdId}`
      if (!cmdReg.has(key) && countOwned(cmdReg.values(), id) >= MAX_CMDS_PER_PLUGIN) return false
      const clean: TmRuntimeCommandDef = {
        id: cmdId,
        label: r.label.trim().slice(0, 120),
        run: () => postTo(id, { __tmplug: 1, kind: 'invoke', what: 'command', cmdId })
      }
      if (typeof r.keywords === 'string' && r.keywords.trim()) clean.keywords = r.keywords.slice(0, 200)
      if (typeof r.hint === 'string' && r.hint.trim()) clean.hint = r.hint.slice(0, 80)
      cmdReg.set(key, { pluginId: id, def: clean })
      notify()
      return true
    },
    unregisterCommand: (cid) => {
      if (typeof cid !== 'string') return
      if (cmdReg.delete(`code:${id}:${cid}`)) notify()
    },
    registerTheme: (t) => {
      if (!deps || typeof t !== 'object' || t === null) return false
      const cleaned = sanitizeTheme(t, `plugin:${id}:dyn`)
      if (
        !cleaned ||
        typeof (t as { id?: unknown }).id !== 'string' ||
        !LOCAL_ID_RE.test((t as { id: string }).id)
      ) {
        return false
      }
      const localId = (t as { id: string }).id
      const tid = `${id}/${localId}`
      if (!themeReg.has(tid) && countOwned(themeReg.values(), id) >= MAX_THEMES_PER_PLUGIN) return false
      themeReg.set(tid, { pluginId: id, def: { ...cleaned, id: tid, builtin: false } })
      notify()
      return true
    },
    unregisterTheme: (localId) => {
      if (typeof localId !== 'string') return
      if (themeReg.delete(`${id}/${localId}`)) notify()
    },
    on: (ev, token) => {
      if (!EVENT_NAMES.has(String(ev)) || !validToken(token)) return
      if (countOwnedEventSubs(id) >= MAX_EVENT_LISTENERS_PER_PLUGIN) return
      const event = ev as TmPluginEventName
      const entry: EventSub = {
        pluginId: id,
        token,
        cb: (payload) => postTo(id, { __tmplug: 1, kind: 'event', event, payload })
      }
      const list = eventReg.get(event) ?? []
      list.push(entry)
      eventReg.set(event, list)
      if (
        event === 'panel-visibility' &&
        visible !== id &&
        list.filter((e) => e.pluginId === id).length === 1
      )
        entry.cb({ visible: false })
      notify()
    },
    off: (token) => {
      notify()
      if (!validToken(token)) return
      for (const [ev, list] of [...eventReg]) {
        const next = list.filter((e) => !(e.pluginId === id && e.token === token))
        if (next.length !== list.length) eventReg.set(ev, next)
      }
    },
    sub: (termId, token) => {
      if (typeof termId !== 'string' || !validToken(token)) return
      if (countOwnedDataSubs(id) >= MAX_DATA_SUBS_PER_PLUGIN) return
      if (!deps?.getTabs().some((t) => t.id === termId)) return
      const subs = dataReg.get(termId) ?? []
      const emit = (data: string, dropped = 0) =>
        postTo(id, { __tmplug: 1, kind: 'data', termId, data, dropped })
      const output =
        frames.get(id)?.info.apiVersion === 2
          ? (subs.find((s) => s.pluginId === id)?.output ?? new PluginOutput(emit))
          : undefined
      subs.push({ pluginId: id, token, output, cb: output ? (data) => output.push(data) : emit })
      dataReg.set(termId, subs)
      notify()
    },
    unsub: (token) => {
      notify()
      if (!validToken(token)) return
      for (const [tid, subs] of [...dataReg]) {
        const next = subs.filter((s) => !(s.pluginId === id && s.token === token))
        if (next.length === subs.length) continue
        if (!next.some((s) => s.pluginId === id)) subs.find((s) => s.pluginId === id)?.output?.dispose()
        if (next.length) dataReg.set(tid, next)
        else dataReg.delete(tid)
      }
    },
    'tabs.list': () => (deps ? deps.getTabs().map((t) => ({ ...t })) : []),
    'tabs.active': () => deps?.getActiveId() || undefined,
    'tabs.activate': (tabId) => {
      if (typeof tabId === 'string' && deps?.getTabs().some((t) => t.id === tabId)) {
        deps.activateTab(tabId)
      }
    },
    'tabs.create': (profileId, cwd) => {
      if (!deps) return Promise.resolve(undefined)
      if (profileId !== undefined && typeof profileId !== 'string') {
        return Promise.resolve(undefined)
      }
      if (cwd !== undefined && typeof cwd !== 'string') return Promise.resolve(undefined)
      return deps.newTab(profileId, cwd)
    },
    'ui.setTheme': (mode) => {
      if (!deps) return
      if (mode === 'dark' || mode === 'light' || mode === 'system') {
        deps.applySettings({ theme: mode as ThemeOption })
      }
    },
    'ui.setScheme': (sid) => {
      if (!deps || typeof sid !== 'string') return
      const def = deps.getThemeDefs().find((t) => t.id === sid)
      if (!def) return
      deps.applySettings(def.type === 'dark' ? { darkTheme: def.id } : { lightTheme: def.id })
    },
    'ui.toggleSidebar': () => {
      if (deps) deps.applySettings({ sidebarVisible: !deps.getSettings().sidebarVisible })
    },
    'ui.openSettings': () => deps?.openSettings(),
    'terminals.write': (termId, data) => {
      if (!deps || typeof termId !== 'string' || typeof data !== 'string' || !data) return false
      if (data.length > MAX_WRITE_CHUNK) return false
      // 只允许向当前存在的标签写入，防注册物残留期向幽灵 id 灌数据
      if (!deps.getTabs().some((t) => t.id === termId)) return false
      deps.writeInput(termId, data)
      return true
    },
    'terminals.cwd': (termId) => {
      if (!deps || typeof termId !== 'string') return Promise.resolve(undefined)
      if (!deps.getTabs().some((t) => t.id === termId)) return Promise.resolve(undefined)
      return deps.termCwd(termId)
    },
    'ui.language': () => language(),
    'ui.colors': () => (deps ? deps.getUiColors() : {}),
    'panel.close': () => deps?.closePluginPanel(id),
    // fs 通道：宿主只透传（op/路径/大小/权限防御全在主进程 pluginFs 收口）；
    // write 第二参为内容、rename 第二参为目标，其余单路径参数
    'fs.list': (path) => fsPassthrough(id, 'list', [path]),
    'fs.stat': (path) => fsPassthrough(id, 'stat', [path]),
    'fs.pickText': () => chooseForPanel(id, 'pickText'),
    'fs.pickFolder': () => chooseForPanel(id, 'pickFolder'),
    'fs.readFolderText': (token, name) => fsPassthrough(id, 'readFolderText', [token, name]),
    'fs.readText': (path) => fsPassthrough(id, 'readText', [path]),
    'fs.readBase64': (path) => fsPassthrough(id, 'readBase64', [path]),
    'fs.create': (path) => fsPassthrough(id, 'create', [path]),
    'fs.write': (path, content) => fsPassthrough(id, 'write', [path, content]),
    'fs.mkdir': (path) => fsPassthrough(id, 'mkdir', [path]),
    'fs.rename': (from, to) => fsPassthrough(id, 'rename', [from, to]),
    'fs.trash': (path) => fsPassthrough(id, 'trash', [path]),
    // copy/move 的 overwrite 第三参原样透传（归一在主进程 pluginFs）
    'fs.copy': (src, dst, overwrite) => fsPassthrough(id, 'copy', [src, dst, overwrite]),
    'fs.move': (src, dst, overwrite) => fsPassthrough(id, 'move', [src, dst, overwrite]),
    'fs.find': (root, q) => fsPassthrough(id, 'find', [root, q]),
    'statusbar.setItem': (itemId, wire) => {
      if (typeof itemId !== 'string' || !LOCAL_ID_RE.test(itemId)) return
      const key = `${id}:${itemId}`
      if (wire === null || wire === undefined) {
        if (statusReg.delete(key)) notifyStatus()
        return
      }
      if (typeof wire !== 'object' || wire === null) return
      const r = wire as Record<string, unknown>
      if (typeof r.text !== 'string' || !r.text.trim()) return
      const clean: TmStatusItem = { text: r.text.slice(0, 200) }
      if (typeof r.color === 'string' && validColor(r.color)) clean.color = r.color
      if (typeof r.tooltip === 'string' && r.tooltip.trim()) clean.tooltip = r.tooltip.slice(0, 200)
      if (r.hasClick === true) {
        clean.onClick = () => postTo(id, { __tmplug: 1, kind: 'invoke', what: 'status', itemId })
      }
      if (!statusReg.has(key) && countOwned(statusReg.values(), id) >= MAX_STATUS_PER_PLUGIN) return
      statusReg.set(key, { pluginId: id, itemId, item: clean })
      notifyStatus()
    }
  }
}

function chooseForPanel(id: string, action: 'pickText' | 'pickFolder') {
  if (visible !== id || !navigator.userActivation.isActive)
    throw Error('Click in the visible panel to open the picker')
  return fsPassthrough(id, action, [])
}

function countOwnedEventSubs(pid: string): number {
  let n = 0
  for (const list of eventReg.values()) n += countOwned(list, pid)
  return n
}

/** fs 通道透传（buildImpls 的局部 helper）：宿主无本地校验——防御全在主进程 */
function fsPassthrough(pluginId: string, op: string, args: unknown[]): Promise<FsCallShape> {
  if (!deps) return Promise.resolve({ ok: false, error: 'host not ready' })
  return deps.pluginFsCall(pluginId, op, args)
}

function countOwnedDataSubs(pid: string): number {
  let n = 0
  for (const subs of dataReg.values()) n += countOwned(subs, pid)
  return n
}

/** App 挂载时安装依赖与帧桥消息监听（单次；不再向宿主 window 注入任何全局对象） */
export function initPluginHost(d: PluginHostDeps): void {
  if (deps) return
  deps = d
  if (!msgListenerInstalled) {
    msgListenerInstalled = true
    window.addEventListener('message', (ev: MessageEvent) => {
      const d = ev.data as TmFrameMsg | null
      if (!d || typeof d !== 'object' || (d as { __tmplug?: number }).__tmplug !== 1) return
      // 来源甄别：只认自家管理的 iframe（event.source 比对），origin 再核一遍
      let entry: FrameEntry | undefined
      for (const f of frames.values()) {
        if (f.frame.contentWindow === ev.source) {
          entry = f
          break
        }
      }
      if (!entry || ev.origin !== entry.origin) return
      if (d.kind === 'ready') {
        if (entry.ready) return
        entry.ready = true
        entry.loadMs = Math.round(performance.now() - entry.started)
        window.clearTimeout(entry.timeout)
        notify()
        return
      }
      if (d.kind === 'failed') {
        failFrame(entry, String(d.message).slice(0, 320))
        return
      }
      if (d.kind === 'log') {
        // 插件帧的异常回传（帧 console 渲染层默认看不到）
        console.error(tr('[plugin-host] 插件 {0} 帧内错误:', entry.id), d.message)
        return
      }
      if (d.kind !== 'call' || typeof d.method !== 'string') return
      if (
        !Object.hasOwn(entry.impls, d.method) ||
        !Array.isArray(d.args) ||
        d.args.length > 4 ||
        !allowedMethod(entry.info, d.method, d.args)
      ) {
        replyTo(ev.source, entry.origin, d.id, false, 'Permission denied or unknown method')
        return
      }
      const impl = entry.impls[d.method]
      const src = ev.source
      if (typeof impl !== 'function') {
        replyTo(src, entry.origin, d.id, false, `unknown method: ${d.method}`)
        return
      }
      let result: unknown
      try {
        result = impl(...(Array.isArray(d.args) ? d.args : []))
      } catch (e) {
        replyTo(src, entry.origin, d.id, false, e)
        return
      }
      // impl 可能返回 Promise（tabs.create）：统一落定后回执；帧已重建时回执
      // 发往旧 contentWindow 会被浏览器丢弃，插件侧有 15s 超时兜底
      Promise.resolve(result).then(
        (r) => replyTo(src, entry.origin, d.id, true, r),
        (e) => replyTo(src, entry.origin, d.id, false, e)
      )
    })
  }
}

/** App 注册快照消费者（命令、主题或运行状态变化时重渲染） */
export function onHostChange(cb: (s: HostSnapshot) => void): void {
  changeCb = cb
}

/** 隐藏容器：0 尺寸零视觉足迹，脚本正常执行（不用 display:none，避开定时器
    节流的边缘行为差异） */
function ensureContainer(): void {
  if (container) return
  container = document.createElement('div')
  container.className = 'plugin-frames'
  container.setAttribute('aria-hidden', 'true')
  document.body.appendChild(container)
}

function createFrame(info: PluginInfo, frameKey: string): void {
  const { id, panel, entry } = info
  if (!entry) return
  if (frames.has(id)) return
  const body = panel ? (deps?.getPanelBodyEl() ?? null) : null

  ensureContainer()
  const frame = document.createElement('iframe')
  // allow-same-origin：tmplug://<id> 是每插件独立 origin（与应用页面跨源），
  // 放行只为让插件拿到自己 origin 的存储与规范的 event.origin；沙箱逃逸
  // 风险面在"帧与嵌入者同源"场景，这里构造上就不成立
  frame.setAttribute('sandbox', 'allow-scripts allow-same-origin')
  frame.setAttribute('title', `plugin:${id}`)
  if (panel) frame.className = 'plugin-panel-frame'
  else frame.setAttribute('aria-hidden', 'true')
  frame.src = `tmplug://${id}/__tmplug_host__?entry=${encodeURIComponent(entry)}`
  // 面板帧挂 App 的面板 body 容器（可见 UI；容器由 React 常驻渲染，本模块
  // 只命令式管理其子节点）；面板容器缺失的边缘时序降级挂隐藏容器——帧照常
  // 执行（命令/状态栏仍可用），下次 plugins:list 重扫时回到面板
  if (panel && body) body.appendChild(frame)
  else container!.appendChild(frame)
  const item: FrameEntry = {
    info,
    ready: false,
    started: performance.now(),
    timeout: window.setTimeout(() => failFrame(item, 'Activation timeout'), 15000),
    id,
    frameKey,
    frame,
    origin: `tmplug://${id}`,
    impls: buildImpls(id),
    panel: panel ? true : undefined
  }
  frames.set(id, item)
  syncSleep(item)
  if (panel) frame.style.display = activePanelId === id ? '' : 'none'
}

function failFrame(item: FrameEntry, message: string) {
  if (frames.get(item.id) !== item) return
  failures.set(item.id, { message, key: item.frameKey })
  removeFrame(item.id)
}
function removeFrame(id: string) {
  const item = frames.get(id)
  if (!item) return
  window.clearTimeout(item.timeout)
  window.clearTimeout(item.sleep)
  frames.delete(id)
  item.frame.remove()
  teardown(id)
}

export function setActivePanel(pluginId: string) {
  activePanelId = pluginId
  for (const f of frames.values()) if (f.panel) f.frame.style.display = f.id === pluginId ? '' : 'none'
}
// Private delivery only. A plugin with the same ID, or an event subscriber, must
// never receive a path clicked in a terminal.
export function revealInFiles(path: string): boolean {
  const frame = frames.get('files')
  if (visible !== 'files' || !frame?.ready || !frame.info.builtin ||
      !frame.info.permDecision?.fsGranted.includes('read')) return false
  postTo('files', { __tmplug: 1, kind: 'event', event: 'files-reveal', payload: path })
  return true
}

export function focusPanelFrame(id: string) {
  frames.get(id)?.frame.focus()
}

function syncSleep(item: FrameEntry) {
  if (visible === item.id) {
    window.clearTimeout(item.sleep)
    item.sleep = undefined
  } else if (item.sleep === undefined && item.info.suspendAfter) {
    item.sleep = window.setTimeout(() => {
      if (frames.get(item.id) === item) suspendPanel(item.id)
    }, item.info.suspendAfter * 1000)
  }
}

export function showPanel(id: string | null) {
  if (visible !== id) {
    const old = visible
    visible = id
    for (const item of frames.values()) syncSleep(item)
    const listeners = eventReg.get('panel-visibility')
    if (old) listeners?.find((s) => s.pluginId === old)?.cb({ visible: false })
    if (id) listeners?.find((s) => s.pluginId === id)?.cb({ visible: true })
  }
  if (id) requested.add(id)
  return loadCodePlugins(catalog)
}
export function suspendPanel(id: string) {
  if (visible === id || frames.get(id)?.info.activation !== 'panel') return
  requested.delete(id)
  removeFrame(id)
}
export function restartPlugin(id: string) {
  removeFrame(id)
  failures.delete(id)
  requested.add(id)
}

export function loadCodePlugins(infos: PluginInfo[]): PluginPermPrompt[] {
  catalog = infos
  const active = new Set(infos.filter((p) => !p.disabled && p.entry).map((p) => p.id))
  for (const id of requested) if (!active.has(id)) requested.delete(id)
  for (const id of failures.keys()) if (!active.has(id)) failures.delete(id)
  const prompts: PluginPermPrompt[] = []
  const keep = new Set<string>()
  for (const info of infos) {
    const state = activationState(info, requested.has(info.id))
    const perm = info.permDecision
    if (state === 'prompt' && perm)
      prompts.push({
        id: info.id,
        name: pluginLabel(info).name,
        requestId: info.requestId!,
        builtin: !!info.builtin,
        hosts: perm.hosts,
        fs: perm.fs,
        terminal: info.permissions?.terminal ?? [],
        legacy: info.apiVersion === 1
      })
    if (state !== 'running') continue
    keep.add(info.id)
    const key = JSON.stringify([info.requestId, perm?.denied, perm?.omit])
    if (frames.get(info.id)?.frameKey === key || failures.get(info.id)?.key === key) continue
    removeFrame(info.id)
    failures.delete(info.id)
    pluginMeta.set(info.id, { builtin: info.builtin, name: info.name, version: info.version })
    createFrame(info, key)
  }
  for (const id of frames.keys()) if (!keep.has(id)) removeFrame(id)
  notify()
  return prompts
}

function teardown(pid: string): void {
  pluginMeta.delete(pid)

  for (const [k, v] of [...cmdReg]) if (v.pluginId === pid) cmdReg.delete(k)
  for (const [k, v] of [...themeReg]) if (v.pluginId === pid) themeReg.delete(k)
  for (const [key, item] of statusReg) {
    if (item.pluginId !== pid) continue
    statusReg.delete(key)
    notifyStatus()
  }
  for (const [ev, list] of [...eventReg]) {
    const next = list.filter((e) => e.pluginId !== pid)
    if (next.length !== list.length) eventReg.set(ev, next)
  }
  for (const [id, subs] of [...dataReg]) {
    subs.find((s) => s.pluginId === pid)?.output?.dispose()
    const next = subs.filter((s) => s.pluginId !== pid)
    if (next.length === subs.length) continue
    if (next.length) dataReg.set(id, next)
    else dataReg.delete(id)
  }
  notify()
}

/** App 在标签生命周期/设置变化处调用：向插件帧扇出事件（桩内推消息，天然
    隔离异常——帧侧桥再向插件回调 try/catch） */
export function emitTmEvent(event: TmPluginEventName, payload: unknown): void {
  if (event === 'tab-closed') {
    const id = (payload as { id: string }).id
    for (const sub of dataReg.get(id) ?? []) sub.output?.dispose()
    dataReg.delete(id)
  }
  const list = eventReg.get(event)
  if (!list?.length) return
  const sent = new Set<string>()
  for (const e of list) {
    if (sent.has(e.pluginId)) continue
    sent.add(e.pluginId)
    try {
      e.cb(payload)
    } catch (err) {
      console.error(tr('[plugin-host] 插件 {0} 的 {1} 推送失败:', e.pluginId, event), err)
    }
  }
}

/** App 的 term:data 通路挂一层 tap：无订阅时零开销 */
export function dispatchTermData(id: string, data: string): void {
  const subs = dataReg.get(id)
  if (!subs?.length) return
  if (subs.length === 1) {
    subs[0].cb(data)
    return
  }
  const sent = new Set<string>()
  for (const s of subs) {
    if (sent.has(s.pluginId)) continue
    sent.add(s.pluginId)
    try {
      s.cb(data)
    } catch (err) {
      console.error(tr('[plugin-host] 插件 {0} 的数据推送失败:', s.pluginId), err)
    }
  }
}

/** 状态栏项点击：向插件帧推 invoke（App 在点击后自行归还终端焦点） */
export function clickStatusItem(key: string): void {
  const e = statusReg.get(key)
  if (e?.item.onClick) {
    try {
      e.item.onClick()
    } catch (err) {
      console.error(tr('[plugin-host] 状态栏项 {0} 点击推送失败:', key), err)
    }
  }
}
