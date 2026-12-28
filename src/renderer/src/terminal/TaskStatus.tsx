import { emitTmEvent } from '../plugins/pluginHost'
import { tr } from '../../../shared/i18n'
import { useCallback, useSyncExternalStore } from 'react'
import { trackOutput } from './transcript'
import { beginCommand } from '../commands/history'
import type { IMarker, Terminal } from '@xterm/xterm'
import { api } from '../app/api'
import type { CommandStatus } from '../../../shared/types'

type Status = CommandStatus & { process?: string }
interface Pane {
  tab: string
  status: Status
  hidden: () => boolean
  prompt?: IMarker
  promptCwd?: string
  command?: ReturnType<typeof beginCommand>
  complete?: (code: string) => void
  marks: IMarker[]
}
const panes = new Map<string, Pane>()
const unread = new Set<string>()
const byTab = new Map<string, Set<Pane>>()
const listeners = new Map<string, Set<() => void>>()
const notify = (tab: string) => listeners.get(tab)?.forEach((f) => f())
function useSubscription(tab: string) {
  return useCallback((fn: () => void) => {
    const list = listeners.get(tab) ?? new Set()
    list.add(fn)
    listeners.set(tab, list)
    return () => {
      list.delete(fn)
      if (!list.size) listeners.delete(tab)
    }
  }, [tab])
}

export function usePaneStatus(tab: string, id: string) {
  return useSyncExternalStore(useSubscription(tab), () => panes.get(id)?.status)
}

export function markOutput(tab: string, hidden: boolean) {
  if (hidden === unread.has(tab)) return
  if (hidden) unread.add(tab)
  else unread.delete(tab)
  notify(tab)
}

export function commandLines(id: string) {
  return panes.get(id)?.marks.filter((m) => !m.isDisposed).map((m) => m.line) ?? []
}

export function attachStatus(id: string, tab: string, t: Terminal, hidden: () => boolean) {
  if (panes.has(id)) detachStatus(id)
  const pane: Pane = { tab, status: {}, marks: [], hidden }
  panes.set(id, pane)
  const members = byTab.get(tab) ?? new Set()
  members.add(pane)
  byTab.set(tab, members)
  t.parser.registerOscHandler(133, (data) => {
    if (t.buffer.active.type !== 'normal') return false
    const event = data.split(';', 1)[0]
    trackOutput(t, event)
    if (event === 'A') {
      pane.command?.dispose()
      pane.command = undefined
      pane.prompt?.dispose()
      pane.prompt = t.registerMarker()
      const prefix = 'A;tm-cwd='
      pane.promptCwd = data.startsWith(prefix + '/') ? data.slice(prefix.length) : undefined
    } else if (event === 'B' && pane.prompt) {
      pane.command?.dispose()
      pane.command = beginCommand(t, () => pane.promptCwd ?? api.termCwd(id).catch(() => undefined))
    } else if (event === 'C') {
      pane.complete = pane.command?.complete
      void pane.command?.finish()
      pane.command?.dispose()
      pane.command = undefined
      const marker = pane.prompt && !pane.prompt.isDisposed ? pane.prompt : t.registerMarker(-1)
      if (marker) {
        pane.marks.push(marker)
        if (pane.marks.length > 500) pane.marks.shift()?.dispose()
      }
      pane.prompt = undefined
      pane.promptCwd = undefined
    } else if (event === 'D') {
      pane.complete?.(data.split(';')[1] ?? '')
      pane.complete = undefined
    }
    return true
  })
}

export function detachStatus(id: string) {
  const pane = panes.get(id)
  if (!pane) return
  const { tab } = pane
  pane.command?.dispose()
  panes.delete(id)
  byTab.get(tab)?.delete(pane)
  if (!byTab.get(tab)?.size) {
    byTab.delete(tab)
    unread.delete(tab)
  }
  notify(tab)
}

// 未开启 OSC 133 时，仅以 tmux 前台进程提供运行提示，不推断退出码。
export function observeProcesses() {
  const unsubscribe = api.onTask((id, status, completed) => {
    const pane = panes.get(id)
    if (!pane) return
    pane.status = status
    if (completed && status.code!==undefined && status.seconds!==undefined)
      emitTmEvent('task-completed',{id:pane.tab,code:status.code,seconds:status.seconds})
    if (completed && pane.hidden() && status.code !== undefined && status.seconds !== undefined && status.seconds >= 10) {
      api.taskComplete(status.code, status.seconds)
    }
    notify(pane.tab)
  })
  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  const refresh = async () => {
    const index = await api.paneIndex(true).catch(() => [])
    if (stopped) return
    const changed = new Set<string>()
    for (const p of index) {
      const pane = panes.get(p.id)
      if (!pane || pane.status.started) continue
      const process = p.running ? p.command : undefined
      if (process === pane.status.process) continue
      pane.status = { process }
      changed.add(pane.tab)
    }
    changed.forEach(notify)
    timer = setTimeout(refresh, document.hidden ? 8000 : 2500)
  }
  timer = setTimeout(refresh, 2500)
  return () => { stopped = true; clearTimeout(timer); unsubscribe() }
}

export function taskLabel(states: Status[]): string {
  const running = states.find((s) => s.started || s.process)
  const finished = states.find((s) => s.code) ?? states.find((s) => s.code === 0)
  return running ? '▶ ' + (running.process || tr('运行中'))
    : finished ? (finished.code ? '✗ ' + finished.code : '✓') + ' ' + finished.seconds + 's'
    : ''
}

function summary(tab: string): string {
  const states = Array.from(byTab.get(tab) ?? [], (p) => p.status)
  return (unread.has(tab) ? '● ' : '') + taskLabel(states)
}

export function TaskStatus({ tab }: { tab: string }) {
  const label = useSyncExternalStore(useSubscription(tab), () => summary(tab))
  return label ? <span className="task-status" data-failed={label.includes('✗') || undefined}
    title={(label.includes('●') ? tr('有未读输出 ') : '') + label}>{label}</span> : null
}
