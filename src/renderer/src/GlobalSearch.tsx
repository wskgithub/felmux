import { useEffect, useRef, useState } from 'react'
import type { IBuffer, Terminal } from '@xterm/xterm'
import { api, type TermInfo, type UnparkedTab } from './api'
import { commandLines } from './TaskStatus'

interface Row {
  text: string
  line?: number
  screen?: string
  occurrence?: number
}
export interface Hit extends Row {
  tab: string
  pane: string
  parked: boolean
}
interface Group {
  id: string
  label: string
  hits: Hit[]
  more: boolean
}
interface Props {
  tabs: TermInfo[]
  terms: Map<string, Terminal>
  close: () => void
  jump: (hit: Hit, restored?: UnparkedTab) => void
}

const scopes = ['全部', '命令', '目录', '错误', '后台'] as const
const errorPattern = /error|failed|fatal|exception|panic|失败|错误/i

function readLine(buffer: IBuffer, i: number) {
  let text = buffer.getLine(i)?.translateToString(true) ?? ''
  let end = i
  while (text.length < 4096 && end < i + 31 && buffer.getLine(end + 1)?.isWrapped) {
    text += buffer.getLine(++end)!.translateToString(true)
  }
  return { text: text.slice(0, 4096), end }
}

// 恢复、持续输出、回滚区裁剪都可能改变行号。先核实原位置，再按原文从底部反查。
export function highlightHit(t: Terminal, hit: Hit) {
  const buffer = t.buffer.active
  if (hit.occurrence === undefined || (hit.screen && hit.screen !== buffer.type)) return
  const select = (i: number) => {
    const { text, end } = readLine(buffer, i)
    if (!text.includes(hit.text)) return false
    t.scrollToLine(Math.max(0, i - Math.floor(t.rows / 3)))
    t.selectLines(i, end)
    return true
  }
  if (hit.line !== undefined && select(hit.line)) return
  let skip = hit.occurrence
  // 快照过期时只查附近的回滚区，避免为一次点击同步读取上百万行。
  const bottom = Math.min(buffer.length - 1, (hit.line ?? buffer.length) + 32)
  for (let i = bottom; i >= Math.max(0, bottom - 2000); i--) {
    if (buffer.getLine(i)?.isWrapped) continue
    if (skip && readLine(buffer, i).text.includes(hit.text)) skip--
    else if (select(i)) return
  }
}

function* terminalRows(term: Terminal, id: string, commands: boolean): Generator<Row> {
  const markers = commands ? new Set(commandLines(id)) : undefined
  const buffers = term.buffer.active.type === 'alternate' && !commands
    ? [term.buffer.active, term.buffer.normal] : [term.buffer.normal]
  for (const buffer of buffers) {
    for (let i = buffer.length - 1; i >= 0; i--) {
      if (markers ? !markers.has(i) : buffer.getLine(i)?.isWrapped) continue
      yield { text: readLine(buffer, i).text, line: i, screen: buffer.type }
    }
  }
}

export function GlobalSearch({ tabs, terms, close, jump }: Props) {
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<typeof scopes[number]>('全部')
  const [sensitive, setSensitive] = useState(false)
  const [whole, setWhole] = useState(false)
  const [regex, setRegex] = useState(false)
  const [groups, setGroups] = useState<Group[]>([])
  const [selected, select] = useState(0)
  const [status, message] = useState('')
  const [busy, setBusy] = useState(false)
  const expand = useRef<(id: string) => void>(() => {})
  const results = groups.flatMap((g) => g.hits)
  const opening = useRef(false)

  useEffect(() => {
    let canceled = false
    let worker: Worker | undefined
    let timeout: ReturnType<typeof setTimeout>
    const q = query.trim()
    const match = async (rows: Row[]): Promise<number[]> => {
      if (canceled) return []
      const lines = rows.map((r) => r.text)
      if (!q) return lines.map(() => 0)
      const flags = sensitive ? 'u' : 'iu'
      if (!regex) {
        const literal = q.replace(/[.*+?^$()|[\]\\]/g, '\\$&')
        const boundary = '[\\p{L}\\p{N}_]'
        const re = new RegExp(whole ? '(?<!' + boundary + ')' + literal + '(?!' + boundary + ')' : literal, flags)
        return lines.map((s) => s.search(re))
      }
      const active = worker ??= new Worker(new URL('./searchWorker.ts', import.meta.url), { type: 'module' })
      return new Promise<number[]>((resolve, reject) => {
        timeout = setTimeout(() => {
          active.terminate()
          reject(Error('正则匹配超时，请简化表达式'))
        }, 1500)
        active.onmessage = (e) => {
          clearTimeout(timeout)
          if (e.data === null) reject(Error('正则表达式无效'))
          else resolve(e.data)
        }
        active.onerror = () => { clearTimeout(timeout); reject(Error('正则搜索无法启动')) }
        active.postMessage({ pattern: q, flags, lines })
      })
    }

    const search = async () => {
      const [panes, background] = await Promise.all([api.paneIndex(), api.listBackground()])
      if (canceled) return
      const labels = new Map([...tabs, ...background].map((t) => [t.id, t.title]))
      const tabNumbers = new Map(tabs.map((t, i) => [t.id, i + 1]))
      const byTab = new Map<string, typeof panes>()
      for (const p of panes) {
        const siblings = byTab.get(p.tabId) ?? []
        siblings.push(p)
        byTab.set(p.tabId, siblings)
      }
      const found: Group[] = []
      const sources = new Map<string, AsyncGenerator<Hit>>()
      async function* scan(p: typeof panes[number], label: string): AsyncGenerator<Hit> {
        const base = { tab: p.tabId, pane: p.id, parked: p.parked }
        const text = scope === '目录' ? p.cwd : scope === '命令' ? p.command : p.command + ' · ' + p.cwd
        if (scope !== '错误') {
          const [pos, title] = await match([{ text }, { text: label }])
          if (pos >= 0 || (scope === '全部' && title >= 0)) yield { ...base, text }
        }
        if (scope === '目录' || (!q && scope !== '错误' && scope !== '命令') || canceled) return
        const term = terms.get(p.id)
        if (p.parked && scope === '命令') return
        const rows: Iterable<Row> = p.parked
          ? (await api.backgroundRows(p.id)).reverse().map((text) => ({ text }))
          : term ? terminalRows(term, p.id, scope === '命令') : []
        const occurrences = new Map<string, number>()
        const iterator = rows[Symbol.iterator]()
        while (!canceled) {
          const batch: Row[] = []
          while (batch.length < 256) {
            const row = iterator.next()
            if (row.done) break
            batch.push(row.value)
          }
          if (!batch.length) break
          const positions = await match(batch)
          for (const [i, pos] of positions.entries()) {
            const row = batch[i]
            if (pos < 0 || (scope === '错误' && !errorPattern.test(row.text))) continue
            const start = Math.max(0, pos - 60)
            const excerpt = row.text.slice(start, start + 300)
            const occurrence = occurrences.get(excerpt) ?? 0
            occurrences.set(excerpt, occurrence + 1)
            yield { ...base, ...row, text: excerpt, occurrence }
          }
          if (batch.length < 256) break
          await new Promise((resolve) => void setTimeout(resolve, 0))
        }
      }
      // 每个窗格独立分页。多读一条确认还有结果，展开时从保留的游标继续。
      const page = async (group: Group, size: number) => {
        const source = sources.get(group.id)!
        const limit = group.hits.length + size
        while (!canceled && group.hits.length <= limit) {
          const next = await source.next()
          if (next.done) { group.more = false; break }
          group.hits.push(next.value)
        }
        if (canceled) return
        if (!group.hits.length) { sources.delete(group.id); return }
        if (!found.includes(group)) found.push(group)
      }
      const publish = () => {
        if (canceled) return
        setGroups(found.map((g) => ({ ...g, hits: g.more ? g.hits.slice(0, -1) : [...g.hits] })))
        message(found.length ? '匹配 ' + found.length + ' 个窗格' : '没有找到匹配项')
        setBusy(false)
      }
      for (const siblings of byTab.values()) {
        for (const [i, p] of siblings.entries()) {
          if (canceled) return
          if (scope === '后台' && !p.parked) continue
          const label = (p.parked ? '后台 · ' : (tabNumbers.get(p.tabId) ?? '') + '. ') + (labels.get(p.tabId) || p.command) +
            (siblings.length > 1 ? ' · 分屏 ' + (i + 1) : '')
          sources.set(p.id, scan(p, label))
          await page({ id: p.id, label, hits: [], more: true }, 5)
        }
      }
      publish()
      expand.current = (id) => {
        const group = found.find((g) => g.id === id)
        if (canceled || !group?.more) return
        setBusy(true)
        void page(group, 50).then(publish).catch(fail)
      }
    }
    const fail = (e: unknown) => {
      if (canceled) return
      setBusy(false)
      message(e instanceof Error ? e.message : '读取终端失败，请检查连接')
    }
    setBusy(true)
    message('查找中…')
    setGroups([])
    select(0)
    const timer = setTimeout(() => void search().catch(fail), 180)
    return () => {
      canceled = true
      clearTimeout(timer)
      clearTimeout(timeout)
      worker?.terminate()
      expand.current = () => {}
    }
  }, [query, scope, terms, tabs, sensitive, whole, regex])

  const open = async (hit?: Hit) => {
    if (!hit || opening.current) return
    opening.current = true
    const restored = hit.parked ? await api.unpark(hit.tab).catch(() => null) : undefined
    if (restored === null) {
      opening.current = false
      return message('无法恢复，请检查连接和后台会话')
    }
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
      <div className="utility-row search-options">{scopes.map((s) => <button key={s} onClick={() => setScope(s)}
        aria-pressed={s === scope}
        className={'perm-btn' + (s === scope ? ' primary' : '')}>{s}</button>)}
        <label><input type="checkbox" checked={sensitive} onChange={(e) => setSensitive(e.target.checked)} />区分大小写</label>
        <label><input type="checkbox" checked={!regex && whole} disabled={regex} onChange={(e) => setWhole(e.target.checked)} />全词</label>
        <label><input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} />正则</label>
      </div>
      <div className="utility-results">{groups.map((g) =>
        <section key={g.id} className="search-group">
          <strong>{g.label}</strong>
          {g.hits.map((r, i) =>
            <button key={i} className={results[selected] === r ? 'current' : ''} onClick={() => void open(r)}>
              <code title={r.text}>{r.text}</code>
            </button>)}
          {g.more && <button className="show-more" disabled={busy} onClick={() => expand.current(g.id)}>显示更多</button>}
        </section>)}</div>
      <small role="status">{status}　前台搜索当前屏幕和回滚区，后台查最近 500 行。选择后台结果将恢复该标签。</small>
    </div>
  </div>
}
