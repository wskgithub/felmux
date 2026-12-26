import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api } from './api'
import { clearHistory, entryKey, getRecent, subscribeHistory, validEntry, type Entry } from './history'

const storageKey = 'term-manager.command-favorites.v1'
function readFavorites(): Entry[] {
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(rows)) return rows.filter(validEntry).slice(0, 200)
  } catch { /* 无效数据不作为可粘贴内容 */ }
  return []
}

interface Props {
  id: string
  enabled: boolean
  change: (enabled: boolean) => void
  insert: (id: string, text: string) => boolean
  close: () => void
}

export function CommandHistory({ id: initialId, enabled, change, insert, close }: Props) {
  const [id] = useState(initialId)
  const recent = useSyncExternalStore(subscribeHistory, getRecent)
  const [favorites, setFavorites] = useState(readFavorites)
  const [query, setQuery] = useState('')
  const [onlyStars, setOnlyStars] = useState(false)
  const [project, setProject] = useState(false)
  const [root, setRoot] = useState('')
  const [index, setIndex] = useState(0)
  const [error, setError] = useState('')
  const list = useRef<HTMLDivElement>(null)
  const pending = useRef(false)
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    let stopped = false
    void api.projectInfo(id, true).then((p) => {
      if (!stopped) setRoot(p.root || p.cwd)
    }).catch(() => {})
    return () => { mounted.current = false; stopped = true }
  }, [id])

  const stars = useMemo(() => new Set(favorites.map(entryKey)), [favorites])
  const all = useMemo(() => {
    const keys = new Set(recent.map(entryKey))
    return [...recent, ...favorites.filter((f) => !keys.has(entryKey(f)))]
  }, [recent, favorites])
  const toggle = (entry: Entry) => {
    const key = entryKey(entry)
    const rows = stars.has(key) ? favorites.filter((f) => entryKey(f) !== key) : [entry, ...favorites]
    if (rows.length > 200) return setError('最多收藏 200 条命令，请先取消部分收藏。')
    try {
      localStorage.setItem(storageKey, JSON.stringify(rows))
      setFavorites(rows)
      setError('')
    } catch { setError('无法保存收藏，请检查本地存储空间。') }
  }

  const needle = query.toLowerCase()
  const rows = (onlyStars ? favorites : all)
    .filter((e) => (!project || (root && (e.cwd === root || e.cwd.startsWith(root === '/' ? '/' : root + '/')))) &&
      (e.text.toLowerCase().includes(needle) || e.cwd.toLowerCase().includes(needle)))
  const selected = Math.min(index, rows.length - 1)
  useEffect(() => { list.current?.querySelector('.current')?.scrollIntoView({ block: 'nearest' }) }, [selected])

  const choose = async (entry: Entry) => {
    if (pending.current || !validEntry(entry)) return
    pending.current = true
    const busy = await api.paneBusy(id).catch(() => true)
    pending.current = false
    if (!mounted.current) return
    if (busy || !insert(id, entry.text)) setError('当前窗格不可用或有任务在运行。可复制命令，待 Shell 空闲后粘贴。')
    else close()
  }

  return <div className="perm-overlay utility-overlay" data-dialog="history" role="dialog" aria-modal="true"
    aria-label="命令历史" onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}
    onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Escape') close() }}>
    <div className="perm-card utility-card">
      <div className="perm-title">命令历史</div>
      <div className="utility-row">
        <input autoFocus type="search" placeholder="搜索命令或目录" aria-label="搜索命令或目录" value={query}
          onChange={(e) => { setQuery(e.target.value); setIndex(0) }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229 || !rows.length) return
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault()
              setIndex((selected + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length)
            } else if (e.key === 'Enter') {
              e.preventDefault()
              if (!e.repeat) void choose(rows[selected])
            }
          }} />
        <label><input type="checkbox" checked={onlyStars} onChange={() => { setOnlyStars(!onlyStars); setIndex(0) }} />只看收藏</label>
        <label title={root || '无法读取当前目录'}><input type="checkbox" checked={project} disabled={!root}
          onChange={() => { setProject(!project); setIndex(0) }} />当前项目</label>
      </div>
      <div className="utility-results history-list" ref={list}>
        {rows.map((e, i) => {
          const key = entryKey(e)
          const starred = stars.has(key)
          return <div className="history-row" key={key}>
            <button className={i === selected ? 'current' : ''} title={e.text} onClick={() => void choose(e)}>
              <span title={e.cwd} dir="rtl"><bdi>{e.cwd || '未知目录'}</bdi></span><code>{e.text}</code>
            </button>
            <button aria-pressed={starred} title={starred ? '取消收藏' : '收藏到本机'} onClick={() => toggle(e)}>{starred ? '★' : '☆'}</button>
            <button title="复制命令" onClick={() => { api.writeClipboard(e.text); close() }}>复制</button>
          </div>
        })}
        {!rows.length && <div className="perm-text">{query || onlyStars || project ? '没有匹配的命令' :
          enabled ? '新建 Bash 并执行单行命令后，记录会出现在这里。' : '开启记录后，请新建 Bash 终端。'}</div>}
      </div>
      {error && <div role="alert">{error}</div>}
      <div className="perm-text">↑ ↓ 选择，Enter 仅填入当前窗格。近期记录仅存内存。收藏以明文保存，请勿收藏密钥。</div>
      <div className="utility-row">
        <label><input type="checkbox" checked={enabled} onChange={(e) => change(e.target.checked)} />记录命令（关闭即清空近期记录）</label>
        <button className="perm-btn" disabled={!recent.length} onClick={clearHistory}>清空近期记录</button>
        <button className="perm-btn" onClick={close}>关闭</button>
      </div>
    </div>
  </div>
}
