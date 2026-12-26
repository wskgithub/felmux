import type { Terminal } from '@xterm/xterm'
import { api } from './api'

export interface Entry {
  text: string
  cwd: string
}

let enabled = false
let generation = 0
let cleared = 0
let recent: Entry[] = []
const listeners = new Set<() => void>()
export const getRecent = () => recent
export function subscribeHistory(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
export function clearHistory() {
  cleared++
  recent = []
  listeners.forEach((fn) => fn())
}
export function enableHistory(value: boolean) {
  if (enabled === value) return
  generation++
  enabled = value
  if (!value) clearHistory()
}

export function validEntry(entry: Entry) {
  return typeof entry?.cwd === 'string' && entry.cwd.length <= 4096 &&
    typeof entry.text === 'string' && entry.text.length <= 4096 && /^\S/u.test(entry.text) &&
    !/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(entry.text)
}
export const entryKey = (e: Entry) => JSON.stringify([e.text, e.cwd])

// 只在 OSC 133 B 到 C 之间读取普通屏幕的回显，不监听按键。目录以提示符出现时为准。
export function beginCommand(id: string, t: Terminal, promptCwd?: string) {
  if (!enabled) return
  const marker = t.registerMarker()
  if (!marker) return
  const column = t.buffer.active.cursorX
  const width = t.cols
  const epoch = generation
  const directory = promptCwd ?? api.termCwd(id).catch(() => undefined)
  return {
    dispose: () => marker.dispose(),
    finish: async () => {
      if (!enabled || epoch !== generation || marker.isDisposed || width !== t.cols) return
      const before = cleared
      const buffer = t.buffer.active
      const end = buffer.baseY + buffer.cursorY
      const start = marker.line
      if (start < 0 || end < start || end - start > 128) return
      let text = ''
      for (let i = start; i <= end; ++i) {
        const line = buffer.getLine(i)
        if (!line) return
        if (i > start && !line.isWrapped) {
          // Bash 在 PS0 前回车换行。其他硬换行可能是多行粘贴或续行，不猜测。
          if (i === end && !line.translateToString(true)) break
          return
        }
        const wrapped = i < end && buffer.getLine(i + 1)?.isWrapped
        text += line.translateToString(!wrapped, i === start ? column : 0)
        if (text.length > 4096) return
      }
      const entry = { text, cwd: await directory ?? '' }
      if (!enabled || epoch !== generation || before !== cleared || !validEntry(entry)) return
      recent = [entry, ...recent.filter((e) => e.text !== text || e.cwd !== entry.cwd)].slice(0, 500)
      listeners.forEach((fn) => fn())
    }
  }
}
