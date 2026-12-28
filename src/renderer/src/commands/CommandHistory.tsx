import { tr, language } from '../../../shared/i18n'
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { api } from '../app/api'
import { clearHistory, entryKey, getRecent, subscribeHistory, validEntry, type Entry } from './history'

const storageKey = 'term-manager.command-favorites.v1'
function readFavorites(): Entry[] {
  try {
    const rows = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(rows)) return rows.filter(validEntry).slice(0, 200)
  } catch { /* 无效数据不作为可粘贴内容 */ }
  return []
}

function matches(text: string, needle: string) {
  let pos = -1
  for (const c of needle) {
    pos = text.indexOf(c, pos + 1)
    if (pos < 0) return false
  }
  return true
}
const placeholder = /\{\{([\w\u4e00-\u9fff]+)\}\}/g

interface Props {
  days: number
  id: string
  enabled: boolean
  change: (enabled: boolean) => void
  insert: (id: string, text: string) => boolean
  close: () => void
}

export function CommandHistory({ id: initialId, days, enabled, change, insert, close }: Props) {
  const [id] = useState(initialId)
  const recent = useSyncExternalStore(subscribeHistory, getRecent)
  const [favorites, setFavorites] = useState(readFavorites)
  const [failed, setFailed] = useState(false)
  const [group, setGroup] = useState('')
  const [edit, setEdit] = useState<Entry>()
  const [template, setTemplate] = useState<Entry>()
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
    const entries = new Map(favorites.map((e) => [entryKey(e), e]))
    const keys = new Set(recent.map(entryKey))
    return [...recent.map((e) => ({ ...e, group: entries.get(entryKey(e))?.group })),
      ...favorites.filter((f) => !keys.has(entryKey(f)))]
  }, [recent, favorites])
  const toggle = (entry: Entry) => {
    const key = entryKey(entry)
    const rows = stars.has(key) ? favorites.filter((f) => entryKey(f) !== key) : [entry, ...favorites]
    save(rows)
  }
  const save = (rows: Entry[]) => {
    if (rows.length > 200) return setError(tr('最多收藏 200 条命令，请先取消部分收藏。'))
    try {
      localStorage.setItem(storageKey, JSON.stringify(rows))
      setFavorites(rows)
      if (!rows.some((e) => e.group === group)) setGroup('')
      setEdit(undefined)
      setError('')
    } catch { setError(tr('无法保存收藏，请检查本地存储空间。')) }
  }

  const needle = query.toLowerCase()
  const rows = all
    .filter((e) => (!onlyStars || stars.has(entryKey(e))) && (!failed || !!e.code) && (!group || group === e.group) &&
      (!project || (root && (e.cwd === root || e.cwd.startsWith(root === '/' ? '/' : root + '/')))) &&
      (matches(e.text.toLowerCase(), needle) || matches(e.cwd.toLowerCase(), needle)))
  const selected = Math.min(index, rows.length - 1)
  useEffect(() => { list.current?.querySelector('.current')?.scrollIntoView({ block: 'nearest' }) }, [selected])

  const choose = async (entry: Entry, filled = false) => {
    if (pending.current) return
    if (!validEntry(entry)) return setError(tr('仅支持不含控制字符的单行命令，最多 4096 字符。'))
    if (!filled && stars.has(entryKey(entry)) && entry.text.match(placeholder)) {
      setTemplate(entry)
      setEdit(undefined)
      return
    }
    pending.current = true
    const ready = await api.canInsert(id).catch(() => false)
    pending.current = false
    if (!mounted.current) return
    if (!ready || !insert(id, entry.text)) setError(tr('尚未确认 Shell 已回到提示符。可复制命令，待 Shell 空闲后粘贴。'))
    else close()
  }

  return <div className="perm-overlay utility-overlay" data-dialog="history" role="dialog" aria-modal="true"
    aria-label={tr('命令历史')} onMouseDown={(e) => { if (e.target === e.currentTarget) close() }}
    onKeyDown={(e) => { if (!e.nativeEvent.isComposing && e.key === 'Escape') close() }}>
    <div className="perm-card utility-card">
      <div className="perm-title">{tr('命令历史')}</div>
      <div className="utility-row">
        <input autoFocus type="search" placeholder={tr('搜索命令或目录')} aria-label={tr('搜索命令或目录')} value={query}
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
        <label><input type="checkbox" checked={onlyStars} onChange={() => { setOnlyStars(!onlyStars); setIndex(0) }} />{tr('只看收藏')}</label>
        <label title={root || tr('无法读取当前目录')}><input type="checkbox" checked={project} disabled={!root}
          onChange={() => { setProject(!project); setIndex(0) }} />{tr('当前项目')}</label>
      </div>
      <div className="utility-row">
        <label><input type="checkbox" checked={failed} onChange={() => { setFailed(!failed); setIndex(0) }} />{tr('仅失败')}</label>
        <select aria-label={tr('收藏分组')} value={group} onChange={(e) => { setGroup(e.target.value); setIndex(0) }}>
          <option value="">{tr('全部分组')}</option>
          {[...new Set(favorites.map((e) => e.group).filter(Boolean))].map((g) => <option key={g}>{g}</option>)}
        </select>
        <button className="perm-btn" onClick={() => { setEdit({ text: '', cwd: root }); setTemplate(undefined) }}>{tr('新增模板')}</button>
      </div>
      {edit && <form className="utility-row" key={entryKey(edit)} onSubmit={(event) => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        const row = { text: String(form.get('cmd')), cwd: edit.cwd, group: String(form.get('group')).trim() }
        if (!validEntry(row)) return setError(tr('请输入单行命令，不能以空格开头。'))
        save([row, ...favorites.filter((e) => entryKey(e) !== entryKey(edit) && entryKey(e) !== entryKey(row))])
      }}>
        <input autoFocus name="cmd" defaultValue={edit.text} maxLength={4096} required placeholder={tr('例如 git log -- {{路径}}')} />
        <input name="group" defaultValue={edit.group} placeholder={tr('分组')} maxLength={32} />
        <button className="perm-btn">{tr('保存')}</button>
        <button type="button" className="perm-btn" onClick={() => setEdit(undefined)}>{tr('取消')}</button>
      </form>}
      {template && <form className="utility-row template-values" onSubmit={(e) => {
        e.preventDefault()
        const values = new FormData(e.currentTarget)
        const text = template.text.replace(placeholder, (_, name) => "'" + String(values.get(name)).replaceAll("'", "'\\''") + "'")
        void choose({ ...template, text }, true)
      }}>
        {[...new Set([...template.text.matchAll(placeholder)].map((m) => m[1]))].map((name) =>
          <input key={name} name={name} required placeholder={name} maxLength={1024} />)}
        <button className="perm-btn">{tr('填入')}</button>
        <button type="button" className="perm-btn" onClick={() => setTemplate(undefined)}>{tr('取消')}</button>
      </form>}
      <div className="utility-results history-list" ref={list}>
        {rows.map((e, i) => {
          const key = entryKey(e)
          const starred = stars.has(key)
          return <div className="history-row" key={key}>
            <button className={i === selected ? 'current' : ''} title={e.text} onClick={() => void choose(e)}>
              <span title={e.cwd} dir="rtl"><bdi>{e.cwd || tr('未知目录')}</bdi></span><code>{e.text}</code>
            </button>
            <small title={e.time ? new Date(e.time).toLocaleString(language()) : ''}>{e.group} {e.time ? new Date(e.time).toLocaleTimeString(language()) : ''}
              {e.code !== undefined && tr(' · 退出 {0} · {1}s', e.code, e.seconds)}</small>
            {starred && <button title={tr('编辑收藏和分组')} onClick={() => { setEdit(e); setTemplate(undefined) }}>{tr('编辑')}</button>}
            <button aria-pressed={starred} title={starred ? tr('取消收藏') : tr('收藏到本机')} onClick={() => toggle(e)}>{starred ? '★' : '☆'}</button>
            <button title={tr('复制命令')} onClick={() => { api.writeClipboard(e.text); close() }}>{tr('复制')}</button>
          </div>
        })}
        {!rows.length && <div className="perm-text">{query || onlyStars || project ? tr('没有匹配的命令') :
          enabled ? tr('新建 Bash、Zsh 或 Fish 并执行单行命令后，记录会出现在这里。') : tr('开启记录后，请新建 Bash、Zsh 或 Fish 终端。')}</div>}
      </div>
      {error && <div role="alert">{error}</div>}
      <div className="perm-text">{tr('↑ ↓ 选择，Enter 仅填入当前窗格。')}{days && enabled ? tr('近期记录以明文保留 {0} 天。', days) : tr('近期记录仅存内存。')}{tr('收藏以明文保存，请勿收藏密钥。')}</div>
      <div className="utility-row">
        <label><input type="checkbox" checked={enabled} onChange={(e) => change(e.target.checked)} />{tr('记录命令（关闭即清空近期记录）')}</label>
        <button className="perm-btn" disabled={!recent.length} onClick={clearHistory}>{tr('清空近期记录')}</button>
        <button className="perm-btn" onClick={close}>{tr('关闭')}</button>
      </div>
    </div>
  </div>
}
