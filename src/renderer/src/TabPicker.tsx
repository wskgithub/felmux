import { tr } from '../../shared/i18n'
import { useEffect, useState } from 'react'
import type { Workspace } from './workspaceData'
import type { PaneSummary } from '../../shared/types'
import { api, type TermInfo } from './api'

export type ClosedTab = { title: string; cwd: string; profileId: string; layout?: Workspace }

export function TabPicker({ tabs, closed, open, reopen, layout, close }: {
  tabs: TermInfo[]
  closed: ClosedTab[]
  layout: (item: Workspace) => void
  open: (id: string) => void
  reopen: (t: ClosedTab) => void
  close: () => void
}) {
  const [info, setInfo] = useState<PaneSummary[]>([])
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  useEffect(() => { void api.paneIndex().then(setInfo).catch(() => {}) }, [])
  const rows = tabs.map((t) => {
    const panes = info.filter((p) => p.tabId === t.id)
    const detail = panes.map((p) => p.command + ' ' + p.cwd).join(' · ')
    return { ...t, detail }
  }).filter((t) => (t.title + ' ' + t.detail).toLowerCase().includes(query.toLowerCase()))
  const selected = Math.min(index, rows.length - 1)
  useEffect(() => {
    document.querySelector('[data-dialog=tabs] .current')?.scrollIntoView({ block: 'nearest' })
  }, [selected])
  return <div className="perm-overlay utility-overlay" data-dialog="tabs" role="dialog" aria-modal="true"
    onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}
    onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Escape') close() }}>
    <div className="perm-card utility-card">
      <div className="perm-title">{tr('切换标签 · 最近使用')}</div>
      <div className="utility-row">
        <input type="search" autoFocus placeholder={tr('标签名、目录或进程')} value={query}
          onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !rows.length) return
            if (e.key === 'Enter') open(rows[selected].id)
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              e.preventDefault()
              setIndex((selected + rows.length + (e.key === 'ArrowUp' ? -1 : 1)) % rows.length)
            }
          }} />
        <button className="perm-btn" onClick={close}>{tr('关闭')}</button>
      </div>
      <div className="utility-results">
        {rows.map((t, i) => <button key={t.id} className={i === selected ? 'current' : ''}
          title={t.detail} onClick={() => open(t.id)}><span>{t.title}</span><code>{t.detail}</code></button>)}
        {!rows.length && tr('没有匹配的标签')}
      </div>
      {!!closed.length && !query && <>
        <div className="perm-text">{tr('最近关闭 · 在原目录新建 Shell，不恢复进程')}</div>
        <div className="utility-results closed-tabs">{closed.map((t, i) =>
          <div key={i} className="closed-item"><button title={t.cwd} onClick={() => reopen(t)}><span>{t.title}</span><code>{t.cwd}</code></button>{t.layout && <button onClick={() => layout(t.layout!)}>{tr('布局…')}</button>}</div>)}</div>
      </>}
    </div>
  </div>
}
