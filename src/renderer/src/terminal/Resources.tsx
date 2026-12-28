import { idleCandidates, PRESSURE_ONLY } from '../../../shared/idleTabs'
import { tr } from '../../../shared/i18n'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { ResourceRow } from '../../../shared/types'
import { api, type TermInfo } from '../app/api'

export function Resources({ tabs, asleep, open, close }: {
  tabs: TermInfo[]; asleep: Set<string>; open: (id: string) => void; close: () => void
}) {
  const [rows, setRows] = useState<(ResourceRow & { rate?: number })[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let previous = new Map<string, number>()
    let last = 0
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      try {
        const next = await api.resources()
        if (stopped) return
        const now = performance.now()
        setRows(next.map((item) => ({ ...item, rate: previous.has(item.id)
          ? Math.max(0, item.bytes - previous.get(item.id)!) * 1000 / (now - last) : undefined })))
        previous = new Map(next.map((item) => [item.id, item.bytes]))
        last = now
        setError('')
      } catch { if (!stopped) setError(tr('暂时无法读取资源信息')) }
      if (!stopped) timer = setTimeout(refresh, 2000)
    }
    void refresh()
    return () => { stopped = true; clearTimeout(timer) }
  }, [])
  return <div className="perm-overlay utility-overlay" role="dialog" aria-modal="true" aria-label={tr('资源监视器')}
    onKeyDown={(e) => { if (e.key === 'Escape') close() }} onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}>
    <div className="perm-card utility-card">
      <div className="perm-title">{tr('资源监视器 · ')}{rows.length}{tr(' 个窗格')}</div>
      <p>{tr('按进程树统计。CPU 为存活期平均值，内存为 RSS 之和，可能包含共享页。每两秒刷新。')}</p>
      {error && <p role="alert">{error}</p>}
      <div className="monitor-row"><span>{tr('终端与进程')}</span><span>CPU</span><span>{tr('内存 MiB')}</span><span>{tr('输出 KiB/s')}</span></div>
      <div className="utility-results">{rows.map((r) => <button className="monitor-row" key={r.id}
        disabled={r.parked} onClick={() => open(r.id)}>
        <span>{r.parked ? tr('后台') : tabs.find((t) => t.id === r.tabId)?.title}
          {asleep.has(r.tabId) ? tr(' · 休眠') : ''} · {r.title}</span>
        <span>{r.stats ? r.stats.percent.toFixed(1) + '%' : '—'}</span>
        <span>{r.stats ? (r.stats.kib / 1024).toFixed(1) : '—'}</span>
        <span>{r.rate === undefined ? '—' : (r.rate / 1024).toFixed(1)}</span>
      </button>)}</div>
      <div className="perm-actions"><button autoFocus className="perm-btn" onClick={close}>{tr('关闭')}</button></div>
    </div>
  </div>
}

export function useIdleTabs(tabs: TermInfo[], active: string, minutes: number, wake: boolean, canSuspend: (id: string) => boolean, expected: (id: string) => string[]) {
  const [asleep, setAsleep] = useState(new Set<string>())
  const lastActive = useRef(active)
  const seen = useRef(new Map<string, number>())
  const latest = useRef({ tabs, active, canSuspend, expected, wake, minutes })
  latest.current = { tabs, active, canSuspend, expected, wake, minutes }
  useEffect(() => {
    const ids = new Set(tabs.map((t) => t.id))
    for (const id of seen.current.keys()) if (!ids.has(id)) seen.current.delete(id)
    for (const id of ids) {
      if (!seen.current.has(id) || id === active || id === lastActive.current || wake) seen.current.set(id, Date.now())
    }
    lastActive.current = active
    setAsleep((prev) => {
      if (!prev.size) return prev
      const keep = new Set(tabs.filter(t => t.id !== active && !t.pinned && !t.groupId && !wake).map(t => t.id))
      const next = new Set([...prev].filter(id => keep.has(id)))
      return prev.size === next.size ? prev : next
    })
  }, [tabs, active, wake])
  const checking = useRef(false)
  const sweep = useCallback(async (immediate = false) => {
    if (checking.current || latest.current.wake || latest.current.tabs.length < 2) return
    checking.current = true
    try {
      if (!immediate && minutes === PRESSURE_ONLY && !(await api.memoryIsLow().catch(() => false))) return
      const index = await api.paneIndex(true).catch(() => [])
      const state = latest.current
      if (state.wake || state.minutes !== minutes) return
      const cutoff = Date.now() - (immediate ? 0 : Math.max(1, minutes) * 60000)
      const eligible = idleCandidates(state.tabs, state.active, index, seen.current, cutoff, state.canSuspend, state.expected)
      if (eligible.length) setAsleep(prev => new Set([...prev, ...eligible]))
    } finally {
      checking.current = false
    }
  }, [minutes])
  useEffect(() => {
    if (!minutes) { setAsleep(prev => prev.size ? new Set() : prev); return }
    const timer = setInterval(() => void sweep(), 15000)
    return () => clearInterval(timer)
  }, [minutes, sweep])
  return { asleep, sweep }
}
