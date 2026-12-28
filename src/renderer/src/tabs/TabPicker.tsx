import { tr } from '../../../shared/i18n'
import { useEffect, useMemo, useState } from 'react'
import { tabLabels } from './TabTools'
import type { Workspace } from '../workspaces/workspaceData'
import type { PaneSummary } from '../../../shared/types'
import { api, type TermInfo, type TabGroup } from '../app/api'

export type ClosedTab = { title: string; cwd: string; profileId: string; layout?: Workspace }

export function TabPicker({
  tabs,
  recent,
  directories,
  groups,
  activeId,
  closed,
  open,
  reopen,
  layout,
  close
}: {
  tabs: TermInfo[]
  recent: string[]
  directories: Record<string, string>
  groups: TabGroup[]
  activeId: string
  closed: ClosedTab[]
  layout: (item: Workspace) => void
  open: (id: string) => void
  reopen: (t: ClosedTab) => void
  close: () => void
}) {
  const [info, setInfo] = useState<PaneSummary[]>([])
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  useEffect(() => {
    void api
      .paneIndex()
      .then(setInfo)
      .catch(() => {})
  }, [])
  const entries = useMemo(() => {
    const order = new Map(recent.map((id, index) => [id, index]))
    const byGroup = new Map(groups.map((g) => [g.id, g]))
    const byTab = new Map<string, string[]>()
    for (const p of info) {
      const panes = byTab.get(p.tabId) ?? []
      panes.push(p.command + ' ' + p.cwd)
      byTab.set(p.tabId, panes)
    }
    const labels = tabLabels(tabs, directories)
    return tabs
      .map((t, index) => {
        const group = t.groupId ? byGroup.get(t.groupId) : undefined
        const detail = byTab.get(t.id)?.join(' · ') ?? ''
        return {
          ...t,
          label: labels[index],
          group,
          detail,
          search: [labels[index], group?.name, detail].join(' ').toLowerCase()
        }
      })
      .sort((a, b) => (order.get(a.id) ?? recent.length) - (order.get(b.id) ?? recent.length))
  }, [tabs, groups, recent, info, directories])
  const needle = query.trim().toLowerCase()
  const rows = entries.filter((t) => t.search.includes(needle))
  const history = closed.filter((t) => (t.title + ' ' + t.cwd).toLowerCase().includes(needle))
  const selected = Math.min(index, rows.length - 1)
  useEffect(() => {
    document.querySelector('[data-dialog=tabs] .current')?.scrollIntoView({ block: 'nearest' })
  }, [selected, needle])
  return (
    <div
      className="perm-overlay utility-overlay"
      data-dialog="tabs"
      role="dialog"
      aria-label={tr('搜索标签和最近关闭')}
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229 || e.key !== 'Escape') return
        e.preventDefault()
        if (query) {
          setQuery('')
          setIndex(0)
        } else close()
      }}
    >
      <div className="perm-card utility-card">
        <div className="perm-title">
          {tr('切换标签 · 最近使用')} <small role="status">{tr('{0} 个标签', rows.length)}</small>
        </div>
        <div className="utility-row">
          <input
            type="search"
            autoFocus
            role="combobox"
            aria-expanded="true"
            aria-controls="tab-results"
            aria-activedescendant={selected >= 0 ? 'tab-result-' + selected : undefined}
            aria-label={tr('搜索标签')}
            placeholder={tr('标签名、分组、目录或进程')}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229 || !rows.length) return
              if (e.key === 'Enter') open(rows[selected].id)
              if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                e.preventDefault()
                setIndex((selected + rows.length + (e.key === 'ArrowUp' ? -1 : 1)) % rows.length)
              }
            }}
          />
          <button className="perm-btn" onClick={close}>
            {tr('关闭')}
          </button>
        </div>
        <div id="tab-results" role="listbox" className="utility-results">
          {rows.map((t, i) => (
            <button
              key={t.id}
              id={'tab-result-' + i}
              role="option"
              aria-selected={i === selected}
              aria-current={t.id === activeId}
              tabIndex={-1}
              className={i === selected ? 'current' : ''}
              title={[t.title, t.group?.name, t.detail].filter(Boolean).join(' · ')}
              onClick={() => open(t.id)}
            >
              <i className="dot" style={{ background: t.group?.color ?? t.color ?? 'var(--muted)' }} />
              <span>{t.label}</span>
              {t.group && <small>{t.group.name}</small>}
              <code>{t.detail}</code>
            </button>
          ))}
          {!rows.length && tr('没有匹配的标签')}
        </div>
        {!!history.length && (
          <>
            <div className="perm-text">{tr('最近关闭 · 在原目录新建 Shell，不恢复进程')}</div>
            <div className="utility-results closed-tabs">
              {history.map((t, i) => (
                <div key={i} className="closed-item">
                  <button title={t.cwd} onClick={() => reopen(t)}>
                    <span>{t.title}</span>
                    <code>{t.cwd}</code>
                  </button>
                  {t.layout && <button onClick={() => layout(t.layout!)}>{tr('布局…')}</button>}
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </div>
  )
}
