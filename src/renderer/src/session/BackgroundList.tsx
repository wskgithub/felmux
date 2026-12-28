import { tr } from '../../../shared/i18n'
// 后台终端列表：从新建终端菜单打开。每一项现查命令和工作目录，可单独恢复、
// 单独结束，或一次把全部拉回前台。

import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, type BackgroundTerm, type UnparkedTab } from '../app/api'
import { taskLabel } from '../terminal/TaskStatus'

interface Props {
  onClose: () => void
  onRestored: (items: UnparkedTab[]) => void
}

export function BackgroundList({ onClose, onRestored }: Props): JSX.Element {
  const [rows, setRows] = useState<BackgroundTerm[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const [confirm, setConfirm] = useState('')
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const filter = useRef<HTMLInputElement>(null)
  const selectedRow = useRef<HTMLElement | null>(null)
  const returnFocus = useRef<'row' | 'filter' | null>(null)
  const needle = query.trim().toLowerCase()
  const results = rows?.filter((row) =>
    [row.title, row.command, row.cwd].some((field) => field?.toLowerCase().includes(needle))
  )
  const reload = () => setRevision((n) => n + 1)

  // Stop polling during a decision or mutation. A stale response must never
  // replace the item under the pointer or resurrect a restored terminal.
  useEffect(() => {
    if (busy || confirm) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      if (!document.hidden) {
        const data = await api.listBackground(true).catch(() => null)
        if (stopped) return
        if (!data) {
          setError(tr('无法读取后台终端。'))
          return
        }
        setRows(data)
      }
      timer = setTimeout(refresh, 2500)
    }
    void refresh()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [busy, confirm, revision])

  // The confirm buttons unmount and the filter is disabled while busy.
  // Restore focus in the commit that enables it, before a fast Escape can be lost.
  useLayoutEffect(() => {
    if (busy || confirm || !returnFocus.current) return
    const end =
      returnFocus.current === 'row'
        ? selectedRow.current?.querySelector<HTMLButtonElement>('[data-choice=end]')
        : null
    returnFocus.current = null
    const target = end?.isConnected ? end : filter.current
    target?.focus()
  }, [busy, confirm, revision])

  const cancel = () => {
    returnFocus.current = 'row'
    setConfirm('')
  }
  const act = async (kind: 'end' | 'restore' | 'all', id = '') => {
    if (busy) return
    setError('')
    setBusy(true)
    try {
      if (kind === 'end') await api.killBackground(id)
      else {
        const items = kind === 'all' ? await api.unparkAll() : []
        if (kind === 'restore') {
          const item = await api.unpark(id)
          if (item) items.push(item)
        }
        if (items.length) {
          onRestored(items)
          return
        }
      }
      setRows(null)
    } catch {
      setError(tr('操作失败，请刷新列表后重试。'))
    } finally {
      returnFocus.current = 'filter'
      setConfirm('')
      setBusy(false)
      reload()
    }
  }

  return (
    <div
      className="perm-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bg-heading"
      data-dialog="background"
      onMouseDown={(e) => {
        if (!busy && e.target === e.currentTarget) {
          if (confirm) cancel()
          else onClose()
        }
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        if (busy || e.repeat) return
        if (confirm) cancel()
        else if (query) {
          setQuery('')
          filter.current?.focus()
        } else onClose()
      }}
    >
      <div className="perm-card session-card bg-card" aria-busy={busy}>
        <div className="bg-head">
          <div className="perm-title" id="bg-heading">
            {tr('后台终端')}
            {rows && (
              <small aria-live="polite">
                {' '}
                {results?.length} / {rows.length}
              </small>
            )}
          </div>
          <button
            className="perm-btn primary"
            data-choice="restore-all"
            disabled={!rows?.length || busy || !!needle || !!confirm}
            title={needle ? tr('清空搜索后可全部恢复') : undefined}
            onClick={() => void act('all')}
          >
            {tr('全部恢复')}
          </button>
        </div>
        <input
          ref={filter}
          autoFocus
          className="bg-filter"
          disabled={!!confirm || busy}
          aria-label={tr('搜索标题、命令或路径')}
          placeholder={tr('搜索标题、命令或路径')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {error && (
          <p role="alert">
            {error}{' '}
            <button
              className="perm-btn"
              disabled={busy}
              onClick={() => {
                setError('')
                reload()
              }}
            >
              {tr('重试')}
            </button>
          </p>
        )}
        {!error && rows === null && <p className="perm-text">{tr('正在读取…')}</p>}
        {results?.length === 0 && (
          <p className="perm-text">
            {rows?.length ? tr('没有匹配的后台终端') : tr('没有在后台运行的终端。')}
          </p>
        )}
        {!!results?.length && (
          <ul className="bg-list">
            {results.map((row) => (
              <li
                key={row.id}
                className="bg-row"
                data-bg-id={row.id}
                data-confirm={confirm === row.id || undefined}
              >
                <div className="bg-meta">
                  <div className="bg-title" title={row.title}>
                    <bdi>{row.title}</bdi>{' '}
                    <span
                      className="task-status"
                      data-failed={taskLabel(row.tasks).includes('✗') || undefined}
                    >
                      {taskLabel(row.tasks)}
                    </span>
                  </div>
                  <div className="bg-command" title={row.command}>
                    {row.command}
                  </div>
                  {row.cwd && (
                    <div className="bg-cwd" dir="rtl" title={row.cwd}>
                      <bdi dir="ltr">{row.cwd}</bdi>
                    </div>
                  )}
                  {row.resources && (
                    <div
                      className="bg-cwd bg-resources"
                      title={tr('该标签所有进程的累计 RSS 与各进程生命周期平均 CPU 之和')}
                    >
                      {tr('已运行 ')}
                      {Math.floor(row.resources.seconds / 3600)}
                      {tr(' 时 ')}
                      {Math.floor(row.resources.seconds / 60) % 60}
                      {tr(' 分 ')}
                      {row.resources.seconds % 60}
                      {tr(' 秒 · RSS ')}
                      {(row.resources.kib / 1024).toFixed(1)} MiB · CPU {row.resources.percent.toFixed(1)}%
                    </div>
                  )}
                  {confirm === row.id && (
                    <strong role="alert">{tr('结束此终端及其中的进程？此操作无法撤销。')}</strong>
                  )}
                </div>
                {confirm === row.id ? (
                  <div key="confirm" className="bg-actions">
                    <button
                      autoFocus
                      className="perm-btn"
                      data-choice="cancel-end"
                      disabled={busy}
                      onClick={cancel}
                    >
                      {tr('取消')}
                    </button>
                    <button
                      className="perm-btn danger"
                      data-choice="confirm-end"
                      disabled={busy}
                      onClick={() => void act('end', row.id)}
                    >
                      {tr('确认结束')}
                    </button>
                  </div>
                ) : (
                  <div className="bg-actions">
                    <button
                      className="perm-btn danger"
                      data-choice="end"
                      disabled={busy || !!confirm}
                      onClick={(e) => {
                        selectedRow.current = e.currentTarget.closest('.bg-row')
                        setConfirm(row.id)
                      }}
                    >
                      {tr('结束')}
                    </button>
                    <button
                      className="perm-btn primary"
                      data-choice="restore"
                      disabled={busy || !!confirm}
                      onClick={() => void act('restore', row.id)}
                    >
                      {tr('恢复')}
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="perm-actions">
          <button
            className="perm-btn"
            data-choice="close-list"
            disabled={busy || !!confirm}
            onClick={onClose}
          >
            {tr('关闭')}
          </button>
        </div>
      </div>
    </div>
  )
}
