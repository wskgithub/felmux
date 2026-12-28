import { tr } from '../../../shared/i18n'
import { api, type AppSettings, type TabGroup, type TermInfo } from '../app/api'

export interface SavedTab {
  tab: TermInfo
  layout: string
  directories: string[]
  active: number
  renamed: boolean
  profiles?: string[]
  captions?: string[]
}

export interface Workspace {
  name: string
  tabs: SavedTab[]
  groups: TabGroup[]
  active: string
  fontFamily: string
  fontSize: number
  width: number
  height: number
  command: string
  localOnly?: boolean
}

export interface WindowState {
  tabs: TermInfo[]
  active: string
  groups: TabGroup[]
  renamed: Set<string>
  settings: AppSettings
  names: Record<string, string>
}

export const shell = (id: string) => ['bash', 'zsh', 'fish', 'pwsh'].includes(id)
export const store = 'term-manager.workspaces.v1'
const automatic = 'term-manager.autosave.v1'
const previous = 'term-manager.previous.v1'

export async function capture(state: WindowState, name: string, command = ''): Promise<Workspace> {
  const { tabs, groups, active, renamed, settings, names } = state
  const panes = await api.paneIndex()
  const byTab = new Map<string, typeof panes>()
  for (const pane of panes) {
    if (pane.parked) continue
    const row = byTab.get(pane.tabId) ?? []
    row.push(pane)
    byTab.set(pane.tabId, row)
  }
  const saved: SavedTab[] = []
  for (const tab of tabs) {
    const row = byTab.get(tab.id)
    if (!row?.length) continue
    saved.push({ tab, layout: row[0].layout, directories: row.map((p) => p.cwd),
      profiles: row.map((p) => p.profileId || tab.profileId),
      captions: row.map((p) => names[p.id] ?? ''),
      active: Math.max(0, row.findIndex((p) => p.active)), renamed: renamed.has(tab.id) })
  }
  if (!saved.length) throw Error(tr('没有可保存的前台终端'))
  if (saved.length > 100 || saved.some((t) => t.directories.length > 64)) throw Error(tr('工作区超过 100 标签或单个标签超过 64 个分屏'))
  if (command && !shell(saved[0].profiles?.[0] ?? saved[0].tab.profileId)) throw Error(tr('启动命令仅支持首个标签使用本地 Shell 的工作区'))
  return { name, tabs: saved, groups, active, command, fontFamily: settings.fontFamily,
    fontSize: settings.fontSize, width: window.outerWidth, height: window.outerHeight }
}

const plain = (s: unknown, limit: number) => typeof s === 'string' &&
  s.length <= limit && !/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(s)

// 只接受本应用导出的展示字段。禁止通过 JSON 引入新的 profile、参数或启动命令。
export function validate(w: Workspace, imported: boolean): Workspace {
  const ids = new Set<string>()
  const invalid = () => { throw Error(tr('工作区格式无效，或包含不支持的配置。跨机导入仅支持本地 Shell。')) }
  if (!w || !plain(w.name, 100) || !w.name.trim() || !plain(w.fontFamily, 256) ||
    ![w.width, w.height, w.fontSize].every(Number.isFinite) || !Array.isArray(w.tabs) ||
    !w.tabs.length || w.tabs.length > 100 || !Array.isArray(w.groups) || w.groups.length > 100) invalid()
  const localOnly = imported || !!w.localOnly
  const groupIds = new Set<string>()
  const groups = w.groups.map((g) => {
    if (!g || !plain(g.id, 100) || !g.id || groupIds.has(g.id) || !plain(g.name, 100) || !plain(g.color, 64)) invalid()
    groupIds.add(g.id)
    return { id: g.id, name: g.name, color: /^#[0-9a-f]{6}$/i.test(g.color) ? g.color : '#89b4fa', collapsed: !!g.collapsed }
  })
  const tabs = w.tabs.map((t) => {
    const tab = t?.tab
    if (!tab || !plain(tab.id, 100) || !tab.id || ids.has(tab.id) || !plain(tab.title, 512) ||
      !plain(tab.profileId, 256) || (localOnly && !shell(tab.profileId)) ||
      !Array.isArray(t.directories) || !t.directories.length || t.directories.length > 64 ||
      !t.directories.every((d) => plain(d, 4096) && (!localOnly || d.startsWith('/'))) ||
      (t.profiles !== undefined && !Array.isArray(t.profiles)) ||
      (t.captions !== undefined && !Array.isArray(t.captions)) ||
      !Number.isInteger(t.active) || t.active < 0 || t.active >= t.directories.length ||
      !plain(t.layout, 8192) || !/^[0-9a-f]{4},[\d,x{}\[\]]+$/.test(t.layout)) invalid()
    ids.add(tab.id)
    const profiles = t.directories.map((_, i) => {
      const id = t.profiles?.[i] ?? tab.profileId
      if (!id || !plain(id, 256) || (localOnly && !shell(id))) invalid()
      return id
    })
    const captions = t.directories.map((_, i) => {
      const text = t.captions?.[i]
      return text && plain(text, 40) ? text : ''
    })
    return { tab: { id: tab.id, title: tab.title, profileId: tab.profileId, pinned: !!tab.pinned,
      groupId: groups.find((g) => g.id === tab.groupId)?.id }, directories: t.directories,
      layout: t.layout, profiles, active: t.active, renamed: !!t.renamed, captions }
  })
  return { name: w.name.trim(), tabs, groups, active: ids.has(w.active) ? w.active : tabs[0].tab.id,
    fontFamily: w.fontFamily, fontSize: w.fontSize, width: w.width, height: w.height, localOnly,
    command: !localOnly && plain(w.command, 500) ? w.command : '' }
}

// Compare complete segments. Never turn a relative or parent path from a template
// into an absolute directory under a different project.
function projectPath(path: string) {
  return plain(path,4096) && path.startsWith('/') && path.slice(1).split('/').every(p => p && p!=='.' && p!=='..')
}
function localTab(t: SavedTab) {
  return shell(t.tab.profileId) && t.directories.every((d,i)=>projectPath(d)&&shell(t.profiles?.[i]??t.tab.profileId))
}

export function projectRoot(w: Workspace): string | undefined {
  if (!w.tabs.length || !w.tabs.every(localTab)) return
  const parts=w.tabs[0].directories[0].split('/')
  let size=parts.length
  for(const tab of w.tabs) for(const dir of tab.directories) {
    const next=dir.split('/')
    let i=1
    while(i<size && parts[i]===next[i]) i++
    if(i===1)return
    size=i
  }
  return parts.slice(0,size).join('/')
}

export function activeProject(w: Workspace): Workspace {
  const active=w.tabs.find(t=>t.tab.id===w.active)
  const root=active?.directories[active.active]
  if (!root || !projectPath(root)) throw Error(tr('项目目录无效，请使用非根绝对路径。'))
  const tabs=w.tabs.filter(t=>localTab(t)&&t.directories.every(d=>d===root||d.startsWith(root+'/')))
  if (!active||!tabs.includes(active)) throw Error(tr('当前标签含项目外的窗格或非本地 Shell。'))
  const used=new Set(tabs.map(t=>t.tab.groupId))
  return validate({...w,tabs,groups:w.groups.filter(g=>used.has(g.id))},true)
}

export function copyProject(w: Workspace, name: string, destination: string): Workspace {
  const root=projectRoot(w)
  const target=destination.replace(/\/$/,'')
  if(!root||!projectPath(target))throw Error(tr('项目目录无效，请使用非根绝对路径。'))
  const tabs=w.tabs.map(t=>({...t,directories:t.directories.map(d=>target+d.slice(root.length))}))
  return validate({...w,tabs,name},true)
}

export function portable(w: Workspace) {
  return JSON.stringify({ version: 1, workspace: validate(w, true) }, null, 2)
}
export async function readFile(file: File) {
  if (file.size > 2 * 1024 * 1024) throw Error(tr('工作区超过 2 MiB'))
  const data = JSON.parse(await file.text())
  if (data?.version !== 1) throw Error(tr('不支持的工作区版本'))
  return validate(data.workspace, true)
}
export function load(key = store): Workspace[] {
  try {
    const data = JSON.parse(localStorage.getItem(key) || '[]')
    if (!Array.isArray(data)) return []
    return data.flatMap((entry) => {
      try { return [validate(entry, false)] } catch { return [] }
    })
  } catch { return [] }
}
export function rotateSnapshot(count: number) {
  const all = snapshots().slice(0, count)
  if (all.length) localStorage.setItem(automatic, JSON.stringify(all))
  localStorage.removeItem(previous)
}
export function saveSnapshot(snapshot: Workspace, count: number) {
  const entry = validate(snapshot, false)
  const prior = snapshots()
  const same = prior[0] && JSON.stringify({ ...prior[0], name: '' }) === JSON.stringify({ ...entry, name: '' })
  localStorage.setItem(automatic, JSON.stringify([entry, ...prior.slice(same ? 1 : 0)].slice(0, count)))
}
export function snapshots() {
  return [...load(automatic), ...load(previous)]
}
export function clearSnapshots() {
  localStorage.removeItem(previous)
  localStorage.removeItem(automatic)
}
