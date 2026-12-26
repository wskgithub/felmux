import { useEffect, useState } from 'react'
import type { Terminal } from '@xterm/xterm'
import { api, type TermInfo, type UnparkedTab } from './api'
import { commandLines } from './TaskStatus'

interface Hit {
  tab: string
  pane: string
  label: string
  text: string
  parked: boolean
  line?: number
  screen?: string
}
interface Props {
  tabs: TermInfo[]
  terms: Map<string, Terminal>
  close: () => void
  jump: (hit: Hit, restored?: UnparkedTab) => void
}

const scopes = ['全部', '命令', '目录', '错误', '后台'] as const
const errorPattern = /error|failed|fatal|exception|panic|失败|错误/i

export function GlobalSearch({ tabs, terms, close, jump }: Props) {
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<typeof scopes[number]>('全部')
  const [results, setResults] = useState<Hit[]>([])
  const [selected, select] = useState(0)
  const [status, message] = useState('')
  useEffect(() => {
    let canceled = false
    const search = async () => {
      const q = query.trim().toLowerCase()
      const panes = await api.paneIndex()
      const background = await api.listBackground()
      if (canceled) return
      const hits: Hit[] = []
      const tabLabels = new Map([...tabs, ...background].map((t) => [t.id, t.title]))
      const paneNumbers = new Map<string, number>()
      const counts = new Map<string, number>()
      for (const p of panes) {
        const number = (counts.get(p.tabId) ?? 0) + 1
        counts.set(p.tabId, number)
        paneNumbers.set(p.id, number)
      }
      const base = (p: typeof panes[number]) => ({
        tab: p.tabId, pane: p.id, parked: p.parked,
        label: (p.parked ? '后台 · ' : '') + (tabLabels.get(p.tabId) || p.command) +
          (counts.get(p.tabId)! > 1 ? ' · 分屏 ' + paneNumbers.get(p.id) : '')
      })
      const matches = (s: string) => s.toLowerCase().includes(q)
      for (const p of panes) {
        if ((scope === '后台' && !p.parked) || scope === '错误') continue
        const hit = base(p)
        const text = scope === '目录' ? p.cwd : scope === '命令' ? p.command : p.command + ' · ' + p.cwd
        if (matches(text) || (scope === '全部' && matches(hit.label))) hits.push({ ...hit, text })
      }
      if ((q || scope === '错误') && !['命令', '目录'].includes(scope)) {
        const parked = await api.backgroundMatches(q, scope === '错误')
        for (const { id, text } of parked) {
          const p = panes.find((p) => p.id === id)
          if (p) hits.push({ ...base(p), text })
        }
      }
      if (canceled) return
      if (scope !== '目录' && scope !== '后台' && (q || scope === '错误' || scope === '命令')) {
        for (const p of panes) {
          const term = terms.get(p.id)
          if (!term || p.parked) continue
          const hit = base(p)
          const markers = new Set(commandLines(p.id))
          const buffers = term.buffer.active.type === 'alternate' && scope !== '命令'
            ? [term.buffer.active, term.buffer.normal] : [term.buffer.normal]
          for (const buffer of buffers) {
            for (let i = buffer.length - 1; i >= 0 && hits.length < 150; i--) {
              if (i % 400 === 0) {
                await new Promise((resolve) => setTimeout(resolve, 0))
                if (canceled) return
              }
              if (scope === '命令' && !markers.has(i)) continue
              const row = buffer.getLine(i)
              if (!row || (row.isWrapped && scope !== '命令')) continue
              let text = row.translateToString(true)
              // 同时匹配软换行处的搜索词，保留首行号供跳转。
              let next = i + 1
              while (text.length < 4096 && next < i + 32 && buffer.getLine(next)?.isWrapped) {
                text += buffer.getLine(next++)!.translateToString(true)
              }
              if (!matches(text) || (scope === '错误' && !errorPattern.test(text))) continue
              const start = Math.max(0, text.toLowerCase().indexOf(q) - 60)
              hits.push({ ...hit, text: text.slice(start, start + 300), line: i, screen: buffer.type })
            }
          }
        }
      }
      if (!canceled) {
        setResults(hits.slice(0, 150))
        select(0)
        message(hits.length ? (hits.length >= 150 ? '显示前 150 项' : '共 ' + hits.length + ' 项') : '没有找到匹配项')
      }
    }
    message('查找中…')
    setResults([])
    const timer = setTimeout(() => void search().catch(() => {
      if (!canceled) message('读取终端失败，请检查连接')
    }), 180)
    return () => { canceled = true; clearTimeout(timer) }
  }, [query, scope, terms, tabs])

  const open = async (hit?: Hit) => {
    if (!hit) return
    const restored = hit.parked ? await api.unpark(hit.tab).catch(() => null) : undefined
    if (restored === null) return message('此后台终端已退出')
    jump(hit, restored)
  }
  useEffect(() => {
    document.querySelector('.utility-results .current')?.scrollIntoView({ block: 'nearest' })
  }, [selected])

  return <div className="perm-overlay utility-overlay" role="dialog" aria-modal="true"
    onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}
    onKeyDown={(e) => { if (e.key === 'Escape') close() }}>
    <div className="perm-card utility-card">
      <div className="perm-title">全局搜索</div>
      <input autoFocus type="search" aria-label="全局搜索" placeholder="查找标签、命令、目录和输出"
        value={query} maxLength={200} onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') void open(results[selected])
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            select((i) => Math.max(0, Math.min(results.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))))
          }
        }} />
      <div className="utility-row">{scopes.map((s) => <button key={s} onClick={() => setScope(s)}
        className={'perm-btn' + (s === scope ? ' primary' : '')}>{s}</button>)}</div>
      <div className="utility-results">{results.map((r, i) =>
        <button key={i} className={selected === i ? 'current' : ''} onClick={() => void open(r)}>
          <span title={r.label}>{r.label}</span><code title={r.text}>{r.text}</code>
        </button>)}</div>
      <small>{status}　前台搜索当前屏幕和回滚区，后台查最近 500 行。选择后台结果将恢复该标签。</small>
    </div>
  </div>
}
