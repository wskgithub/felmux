import { useState } from 'react'
import { api, type TermInfo, type TabGroup, type AppSettings, type UnparkedTab } from './api'

interface SavedTab {
  tab: TermInfo
  layout: string
  directories: string[]
  active: number
  renamed: boolean
}

interface Workspace {
  name: string
  tabs: SavedTab[]
  groups: TabGroup[]
  active: string
  fontFamily: string
  fontSize: number
  width: number
  height: number
  command: string
}

interface Props {
  tabs: TermInfo[]
  active: string
  groups: TabGroup[]
  renamed: Set<string>
  settings: AppSettings
  apply: (patch: Partial<AppSettings>) => void
  adopt: (items: UnparkedTab[], activeTab: string, activePanes: Record<string, string>) => void
  close: () => void
}

const store = 'term-manager.workspaces.v1'
const shell = (id: string) => ['bash', 'zsh', 'fish', 'pwsh'].includes(id)
function load(): Workspace[] {
  try {
    const data = JSON.parse(localStorage.getItem(store) || '[]')
    if (!Array.isArray(data)) return []
    return data.filter((w) => w && typeof w.name === 'string' && Array.isArray(w.tabs) &&
      w.tabs.length && w.tabs.length <= 100 && typeof w.command === 'string' &&
      w.tabs.every((t: SavedTab) => t?.tab && typeof t.tab.profileId === 'string' &&
        Array.isArray(t.directories) && t.directories.length && t.directories.length <= 64))
  } catch { return [] }
}

export function Workspaces({ tabs, active, groups, renamed, settings, apply, adopt, close }: Props) {
  const [list, setList] = useState(load)
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const [selected, select] = useState<Workspace>()
  const [run, setRun] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const persist = (next: Workspace[]) => {
    localStorage.setItem(store, JSON.stringify(next))
    setList(next)
  }
  const action = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try { await fn() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const save = async () => {
    if (!name.trim() || list.some((w) => w.name === name.trim())) throw Error('请输入未被使用的名称')
    const panes = await api.paneIndex()
    const saved: SavedTab[] = []
    for (const tab of tabs) {
      const row = panes.filter((p) => p.tabId === tab.id && !p.parked)
      if (!row.length) continue
      saved.push({ tab, layout: row[0].layout, directories: row.map((p) => p.cwd),
        active: Math.max(0, row.findIndex((p) => p.active)), renamed: renamed.has(tab.id) })
    }
    if (!saved.length) throw Error('没有可保存的前台终端')
    if (saved.length > 100 || saved.some((t) => t.directories.length > 64)) throw Error('工作区超过 100 标签或单个标签超过 64 个分屏')
    if (command && !shell(saved[0].tab.profileId)) throw Error('启动命令仅支持首个标签使用本地 Shell 的工作区')
    const entry = { name: name.trim(), tabs: saved, groups, active, command,
      fontFamily: settings.fontFamily, fontSize: settings.fontSize, width: window.outerWidth, height: window.outerHeight }
    persist([entry, ...list])
    select(entry)
    setRun(false)
    setName('')
    setCommand('')
  }
  const restore = async (w: Workspace) => {
    const mapped = new Map(w.groups.map((g) => [g.id, { ...g, id: crypto.randomUUID() }]))
    const items: UnparkedTab[] = []
    const errors: string[] = []
    const activePanes: Record<string, string> = {}
    let activeTab = ''
    const available = [...await api.listProfiles(), ...(await api.listPlugins()).flatMap((p) => p.profiles)]
    for (const { tab } of w.tabs) {
      if (!available.some((p) => p.id === tab.profileId && p.available !== false) && !tab.profileId.startsWith('agent:')) {
        throw Error('找不到终端配置，请先恢复 ' + tab.profileId)
      }
    }
    api.restoreSize(w.width, w.height)
    apply({ fontFamily: w.fontFamily, fontSize: w.fontSize })
    for (const saved of w.tabs) {
      const { tab, directories, renamed } = saved
      try {
        const created = await api.createTerm(tab.profileId, directories[0])
        const group = tab.groupId ? mapped.get(tab.groupId) : undefined
        items.push({ tab: { ...created, groupId: group?.id, pinned: tab.pinned, title: tab.title }, renamed, group })
        if (w.active === tab.id) activeTab = created.id
        const paneIds = [created.id]
        for (const dir of directories.slice(1)) {
          paneIds.push(await api.splitPane(created.id, paneIds.at(-1)!, 'h', dir))
        }
        if (paneIds.length > 1) await api.restoreLayout(created.id, saved.layout)
        activePanes[created.id] = paneIds[saved.active] ?? created.id
      } catch (e) { errors.push(tab.title + ' · ' + String(e)) }
    }
    // 部分恢复失败也要接管已创建的终端，不留下无入口的进程。
    if (items.length) {
      for (const pane of Object.values(activePanes)) api.selectPane(pane)
      adopt(items, activeTab, activePanes)
    }
    if (errors.length) throw Error('部分恢复失败，未执行启动命令。' + errors.join('，'))
    if (run && w.command && shell(items[0].tab.profileId) && !/[\x00-\x1f\x7f]/.test(w.command)) {
      if (await api.termCwd(items[0].tab.id) !== w.tabs[0].directories[0]) throw Error('目录已变化，未执行启动命令')
      api.write(items[0].tab.id, w.command + '\r')
    }
    close()
  }
  return <div className="perm-overlay utility-overlay" role="dialog" aria-modal="true"
    onMouseDown={(e) => { if (!busy && e.target === e.currentTarget) close() }}
    onKeyDown={(e) => { if (!busy && e.key === 'Escape') close() }}>
    <div className="perm-card utility-card">
      <div className="perm-title">工作区</div>
      <form onSubmit={(e) => { e.preventDefault(); void action(save) }}>
        <div className="utility-row">
          <input autoFocus aria-label="工作区名称" placeholder="工作区名称" value={name} maxLength={60}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy) {
                e.preventDefault()
                void action(save)
              }
            }}
            onChange={(e) => setName(e.target.value)} />
          <button className="perm-btn primary" disabled={busy || !name.trim()}>保存当前窗口</button>
        </div>
        <input aria-label="启动命令" placeholder="可选启动命令 · 首个本地 Shell · 明文保存，请勿填写密钥"
          maxLength={500} value={command} onChange={(e) => setCommand(e.target.value)} />
      </form>
      <p>恢复会追加标签并应用原字号、字体与窗口大小。远程连接使用本机已有的终端配置。</p>
      <div className="utility-results">{list.map((w) =>
        <button key={w.name} disabled={busy} className={selected === w ? 'current' : ''}
          onClick={() => { select(w); setRun(false); setError('') }}>
          <span>{w.name}</span><code>{w.tabs.length} 标签 · {w.tabs.reduce((n, t) => n + t.directories.length, 0)} 窗格</code>
        </button>)}</div>
      {selected && <>
        <pre className="paste-preview">{selected.tabs.map((t) => t.tab.title + ' [' + t.tab.profileId + '] ' + t.directories.join(' · ')).join('\n')}</pre>
        {selected.command && <label><input type="checkbox" checked={run} onChange={(e) => setRun(e.target.checked)} />
          本次执行 <code>{selected.command}</code></label>}
      </>}
      {error && <p role="alert">{error}</p>}
      <div className="perm-actions">
        <button className="perm-btn" disabled={busy} onClick={close}>关闭</button>
        {selected && <>
          <button className="perm-btn danger" disabled={busy} onClick={() => void action(async () => {
            persist(list.filter((w) => w !== selected))
            select(undefined)
          })}>删除模板</button>
          <button className="perm-btn primary" data-restore disabled={busy}
            onClick={() => void action(() => restore(selected))}>{busy ? '恢复中…' : '恢复工作区'}</button>
        </>}
      </div>
    </div>
  </div>
}
