// 后台终端列表：从新建终端菜单打开。每一项现查命令和工作目录，可单独恢复、
// 单独结束，或一次把全部拉回前台。

import { useEffect, useRef, useState } from 'react'
import { api, type BackgroundTerm, type UnparkedTab } from './api'
import { taskLabel } from './TaskStatus'

interface Props {
  onClose: () => void
  onRestored: (items: UnparkedTab[]) => void
}

export function BackgroundList({ onClose, onRestored }: Props): JSX.Element {
  const [rows, setRows] = useState<BackgroundTerm[] | null>(null)
  const [busy, setBusy] = useState(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  const reload = () => {
    void api.listBackground(true).then(setRows)
  }

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const refresh = async () => {
      const data = await api.listBackground(true).catch(() => null)
      if (stopped) return
      if (data) setRows(data)
      timer = setTimeout(refresh, 2500)
    }
    void refresh()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      onCloseRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      stopped = true
      clearTimeout(timer)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [])

  const restoreOne = (id: string) => {
    if (busy) return
    setBusy(true)
    void api
      .unpark(id)
      .then((item) => {
        if (item) onRestored([item])
        else reload()
      })
      .finally(() => setBusy(false))
  }

  const restoreAll = () => {
    if (busy || !rows?.length) return
    setBusy(true)
    void api
      .unparkAll()
      .then((items) => {
        if (items.length) onRestored(items)
        else reload()
      })
      .finally(() => setBusy(false))
  }

  const endOne = (id: string) => {
    if (busy) return
    setBusy(true)
    void api
      .killBackground(id)
      .then(reload)
      .finally(() => setBusy(false))
  }

  return (
    <div
      className="perm-overlay"
      role="dialog"
      aria-modal="true"
      data-dialog="background"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="perm-card session-card bg-card">
        <div className="bg-head">
          <div className="perm-title">后台终端</div>
          <button
            className="perm-btn primary"
            data-choice="restore-all"
            disabled={!rows?.length || busy}
            onClick={restoreAll}
          >
            全部恢复
          </button>
        </div>
        {rows === null && <p className="perm-text">正在读取…</p>}
        {rows !== null && rows.length === 0 && <p className="perm-text">没有在后台运行的终端。</p>}
        {rows !== null && rows.length > 0 && (
          <ul className="bg-list">
            {rows.map((row) => (
              <li key={row.id} className="bg-row" data-bg-id={row.id}>
                <div className="bg-meta">
                  <div className="bg-title">{row.title} <span className="task-status"
                    data-failed={taskLabel(row.tasks).includes('✗') || undefined}>{taskLabel(row.tasks)}</span></div>
                  <div className="bg-command">{row.command}</div>
                  {row.resources && <div className="bg-cwd bg-resources" title="该标签所有进程的累计 RSS 与各进程生命周期平均 CPU 之和">
                    已运行 {Math.floor(row.resources.seconds / 3600)} 时 {Math.floor(row.resources.seconds / 60) % 60} 分 {row.resources.seconds % 60} 秒
                    · RSS {(row.resources.kib / 1024).toFixed(1)} MiB · CPU {row.resources.percent.toFixed(1)}%
                  </div>}
                  {row.cwd && <div className="bg-cwd">{row.cwd}</div>}
                </div>
                <div className="bg-actions">
                  <button className="perm-btn" data-choice="end" disabled={busy} onClick={() => endOne(row.id)}>
                    结束
                  </button>
                  <button
                    className="perm-btn primary"
                    data-choice="restore"
                    disabled={busy}
                    onClick={() => restoreOne(row.id)}
                  >
                    恢复
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
        <div className="perm-actions">
          <button className="perm-btn" data-choice="close-list" onClick={onClose}>
            关闭
          </button>
        </div>
      </div>
    </div>
  )
}
