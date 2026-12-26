import { useSyncExternalStore } from 'react'
import type { IMarker, Terminal } from '@xterm/xterm'
import { api } from './api'
import type { CommandStatus } from '../../shared/types'

type Status = CommandStatus & { process?: string }
interface Pane {
  tab: string
  status: Status
  hidden: () => boolean
  prompt?: IMarker
  marks: IMarker[]
}
const panes = new Map<string, Pane>()
const unread = new Set<string>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach((f) => f())
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}

export function markOutput(tab: string, hidden: boolean) {
  if (hidden === unread.has(tab)) return
  if (hidden) unread.add(tab)
  else unread.delete(tab)
  notify()
}

export function commandLines(id: string) {
  return panes.get(id)?.marks.filter((m) => !m.isDisposed).map((m) => m.line) ?? []
}

export function attachStatus(id: string, tab: string, t: Terminal, hidden: () => boolean) {
  const pane: Pane = { tab, status: {}, marks: [], hidden }
  panes.set(id, pane)
  t.parser.registerOscHandler(133, (data) => {
    if (t.buffer.active.type !== 'normal') return false
    const [event] = data.split(';')
    if (event === 'A') {
      pane.prompt?.dispose()
      pane.prompt = t.registerMarker()
    } else if (event === 'C') {
      const marker = pane.prompt && !pane.prompt.isDisposed ? pane.prompt : t.registerMarker(-1)
      if (marker) {
        pane.marks.push(marker)
        if (pane.marks.length > 500) pane.marks.shift()?.dispose()
      }
      pane.prompt = undefined
    }
    return true
  })
}

export function detachStatus(id: string) {
  const tab = panes.get(id)?.tab
  panes.delete(id)
  if (tab && ![...panes.values()].some((p) => p.tab === tab)) unread.delete(tab)
  notify()
}

// 未开启 OSC 133 时，仅以 tmux 前台进程提供运行提示，不推断退出码。
export function observeProcesses() {
  const unsubscribe = api.onTask((id, status, completed) => {
    const pane = panes.get(id)
    if (!pane) return
    pane.status = status
    if (completed && pane.hidden() && status.code !== undefined && status.seconds !== undefined && status.seconds >= 10) {
      api.taskComplete(status.code, status.seconds)
    }
    notify()
  })
  let stopped = false
  let timer: ReturnType<typeof setTimeout>
  const refresh = async () => {
    const index = await api.paneIndex().catch(() => [])
    if (stopped) return
    let changed = false
    for (const p of index) {
      const pane = panes.get(p.id)
      if (!pane || pane.status.started) continue
      const process = p.running ? p.command : undefined
      if (process === pane.status.process) continue
      pane.status = { process }
      changed = true
    }
    if (changed) notify()
    timer = setTimeout(refresh, document.hidden ? 8000 : 2500)
  }
  timer = setTimeout(refresh, 2500)
  return () => { stopped = true; clearTimeout(timer); unsubscribe() }
}

export function taskLabel(states: Status[]): string {
  const running = states.find((s) => s.started || s.process)
  const finished = states.find((s) => s.code) ?? states.find((s) => s.code === 0)
  return running ? '▶ ' + (running.process || '运行中')
    : finished ? (finished.code ? '✗ ' + finished.code : '✓') + ' ' + finished.seconds + 's'
    : ''
}

function summary(tab: string): string {
  const states = [...panes.values()].filter((p) => p.tab === tab).map((p) => p.status)
  return (unread.has(tab) ? '● ' : '') + taskLabel(states)
}

export function TaskStatus({ tab }: { tab: string }) {
  const label = useSyncExternalStore(subscribe, () => summary(tab))
  return label ? <span className="task-status" data-failed={label.includes('✗') || undefined}
    title={(label.includes('●') ? '有未读输出 ' : '') + label}>{label}</span> : null
}
