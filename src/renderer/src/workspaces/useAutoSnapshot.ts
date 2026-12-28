import { tr, language } from '../../../shared/i18n'
import { useEffect, type RefObject } from 'react'
import { DEFAULT_SETTINGS, type AppSettings } from '../app/api'
import { capture, clearSnapshots, rotateSnapshot, saveSnapshot, type WindowState } from './workspaceData'

export function useAutoSnapshot(
  currentWindow: RefObject<WindowState | undefined>,
  disconnected: RefObject<boolean>,
  settings: AppSettings,
  setCreateError: (message: string) => void
) {
  const ready = settings !== DEFAULT_SETTINGS
  const { autoWorkspace, snapshotCount } = settings
  useEffect(() => {
    if (!ready) return
    try {
      if (!autoWorkspace) {
        clearSnapshots()
        return
      }
      rotateSnapshot(snapshotCount)
    } catch {
      setCreateError(tr('自动快照存储不可用'))
      return
    }
    let stopped = false
    let saving = false
    const snapshot = async () => {
      const state = currentWindow.current
      if (!state?.tabs.length || disconnected.current || saving) return
      saving = true
      try {
        const entry = await capture(state, new Date().toLocaleString(language()))
        if (
          !stopped &&
          !disconnected.current &&
          currentWindow.current?.tabs.length === state.tabs.length &&
          state.tabs.every((tab, i) => tab.id === currentWindow.current?.tabs[i]?.id)
        )
          saveSnapshot(entry, snapshotCount)
      } catch (err) {
        if (!stopped && !disconnected.current) setCreateError(tr('自动快照未保存 · {0}', String(err)))
      } finally {
        saving = false
      }
    }
    const first = setTimeout(snapshot, 2500)
    const timer = setInterval(snapshot, 60000)
    return () => {
      stopped = true
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [autoWorkspace, snapshotCount, ready, currentWindow, disconnected, setCreateError])
}
