import { useSyncExternalStore } from 'react'
import type { IMarker, Terminal } from '@xterm/xterm'
import { api } from './api'

type Status = { started?: number; code?: number; seconds?: number; process?: string }
interface Pane {
  tab: string
  status: Status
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
  const pane: Pane = { tab, status: {}, marks: [] }
  panes.set(id, pane)
  t.parser.registerOscHandler(133, (data) => {
    if (t.buffer.active.type !== 'normal') return false
    const [event, value] = data.split(';')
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
      pane.status = { started: Date.now() }
      notify()
    } else if (event === 'D' && pane.status.started) {
      const seconds = Math.floor((Date.now() - pane.status.started) / 1000)
      const code = /^\d{1,5}$/.test(value) ? Number(value) : undefined
      pane.status = { seconds, code }
      if (hidden() && seconds >= 10 && code !== undefined) api.taskComplete(code, seconds)
      notify()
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
  return () => { stopped = true; clearTimeout(timer) }
}

function summary(tab: string): string {
  const states = [...panes.values()].filter((p) => p.tab === tab).map((p) => p.status)
  const running = states.find((s) => s.started || s.process)
  const finished = states.find((s) => s.code) ?? states.find((s) => s.code === 0)
  const label = running ? '▶ ' + (running.process || '运行中')
    : finished ? (finished.code ? '✗ ' + finished.code : '✓') + ' ' + finished.seconds + 's'
    : ''
  return (unread.has(tab) ? '● ' : '') + label
}

export function TaskStatus({ tab }: { tab: string }) {
  const label = useSyncExternalStore(subscribe, () => summary(tab))
  return label ? <span className="task-status" data-failed={label.includes('✗') || undefined}
    title={(label.includes('●') ? '有未读输出 ' : '') + label}>{label}</span> : null
}
