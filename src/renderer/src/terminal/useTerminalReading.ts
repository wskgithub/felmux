import { tr } from '../../../shared/i18n'
import { useEffect, useRef, type MutableRefObject } from 'react'
import type { Terminal } from '@xterm/xterm'
import { api } from '../app/api'
import { holdPosition, lastOutput, transcript } from './transcript'

interface ReadingOptions {
  terms: MutableRefObject<Map<string, Terminal>>
  paused: ReadonlySet<string>
  setPaused: (ids: Set<string>) => void
  locked: (id: string) => boolean
  setCreateError: (message: string) => void
  focusActiveTerm: () => void
  arrange: (layout: 'undo') => void
}

export function useTerminalReading({
  terms,
  paused,
  setPaused,
  locked,
  setCreateError,
  focusActiveTerm,
  arrange
}: ReadingOptions) {
  const holds = useRef(new Map<string, () => void>())
  const releaseHold = (id: string) => {
    holds.current.get(id)?.()
    if (holds.current.delete(id)) setPaused(new Set(holds.current.keys()))
  }
  const follow = (id: string) => {
    releaseHold(id)
    terms.current.get(id)?.scrollToBottom()
  }
  const toggleHold = (id: string) => {
    const t = terms.current.get(id)
    if (holds.current.has(id)) follow(id)
    else if (t && t.buffer.active.type === 'normal') {
      holds.current.set(id, holdPosition(t))
      setPaused(new Set(holds.current.keys()))
    } else setCreateError(tr('仅普通屏幕可以暂停跟随'))
    focusActiveTerm()
  }
  const protect = (id: string) => {
    void api.protectPane(id, !locked(id)).catch((e) => setCreateError(String(e)))
    focusActiveTerm()
  }
  const copyOrExport = async (id: string, save: boolean) => {
    const t = terms.current.get(id)
    if (!t) return
    try {
      const text = save ? transcript(t) : lastOutput(t)
      if (!text) throw Error(tr('没有可用的输出'))
      if (save) await api.saveText('log', text + '\n')
      else api.writeClipboard(text)
      setCreateError('')
    } catch (e) {
      setCreateError(String(e))
    }
    focusActiveTerm()
  }
  const readingActions = (id: string) => [
    {
      key: 'read-only',
      label: locked(id) ? tr('关闭窗格只读') : tr('开启窗格只读'),
      keywords: 'readonly lock',
      action: () => protect(id)
    },
    {
      key: 'hold-output',
      label: paused.has(id) ? tr('继续跟随输出') : tr('暂停跟随输出'),
      keywords: 'pause follow',
      action: () => toggleHold(id)
    },
    {
      key: 'copy-output',
      label: tr('复制上一条命令输出'),
      keywords: 'copy output',
      action: () => void copyOrExport(id, false)
    },
    {
      key: 'save-log',
      label: tr('导出当前缓冲区日志…'),
      keywords: 'export log',
      action: () => void copyOrExport(id, true)
    },
    {
      key: 'undo-layout',
      label: tr('撤销上次布局调整'),
      keywords: 'undo layout',
      action: () => void arrange('undo')
    }
  ]
  useEffect(() => {
    const active = holds.current
    return () => {
      for (const dispose of active.values()) dispose()
      active.clear()
    }
  }, [])
  return { releaseHold, follow, toggleHold, protect, readingActions }
}
