import type { ReadableLine } from '../search/searchRows'

interface CommandTerminal {
  cols: number
  registerMarker(): { line: number; isDisposed: boolean; dispose(): void } | undefined
  buffer: {
    active: {
      cursorX: number
      cursorY: number
      baseY: number
      getLine(row: number): ReadableLine | undefined
    }
  }
}

export interface Entry {
  text: string
  cwd: string
  time?: number
  code?: number
  seconds?: number
  group?: string
}

let enabled = false
let generation = 0
let cleared = 0
let recent: Entry[] = []
// 目录查询可能乱序返回；同一毫秒内也按 OSC 133 C 到达顺序排列，不写入持久化格式。
let sequence = 0
const order = new WeakMap<Entry, number>()
const listeners = new Set<() => void>()
export const getRecent = () => recent
export function subscribeHistory(fn: () => void) {
  listeners.add(fn)
  return () => { listeners.delete(fn) }
}
const storage = 'term-manager.recent.v1'
let retention = 0
let exclusions: string[] = []
let expiry: ReturnType<typeof setTimeout> | undefined
function allowed(e: Entry) {
  if (!validEntry(e)) return false
  const text = exclusions.length ? e.text.toLowerCase() : ''
  return !/(?:password|passwd|secret|token|api[_-]?key|authorization|private[_-]?key)\s*['"]?\s*[:=\s]|(?:^|\s)-p\S+|:\/\/[^/\s]+:[^/\s]+@|(?:^|\s)(?:sshpass|mysqladmin)\s/i.test(e.text) &&
    !exclusions.some((s) => text.includes(s))
}
function publish() {
  clearTimeout(expiry)
  const now = Date.now()
  if (retention) recent = recent.filter((e) => typeof e.time === 'number' &&
    e.time <= now && e.time > now - retention)
  try {
    if (retention && recent.length) localStorage.setItem(storage, JSON.stringify(recent))
    else localStorage.removeItem(storage)
  } catch { /* 存储不可用时仍可使用内存记录 */ }
  if (retention && recent.length) {
    const next = Math.min(...recent.map((e) => e.time!)) + retention
    expiry = setTimeout(publish, Math.min(86_400_000, Math.max(1, next - now)))
  }
  listeners.forEach((fn) => fn())
}
export function clearHistory() {
  cleared++
  recent = []
  publish()
}
export function enableHistory(value: boolean, days: number, skip: string) {
  exclusions = skip.toLowerCase().split(/[,，]/).map((s) => s.trim()).filter(Boolean)
  retention = value ? days * 86_400_000 : 0
  if (value !== enabled) generation++
  if (!enabled && value && retention) {
    try {
      const rows = JSON.parse(localStorage.getItem(storage) ?? '[]')
      if (Array.isArray(rows)) recent = rows.slice(0, 500)
    } catch { /* 损坏的存储不作为可填入内容 */ }
  }
  enabled = value
  if (!value) clearHistory()
  else {
    // 加载和设置变更时检查已有记录。退出码更新不需要重扫所有命令文本。
    recent = recent.filter(allowed)
    publish()
  }
}

export function validEntry(entry: Entry) {
  return (entry?.group === undefined || typeof entry.group === 'string') &&
    (entry?.time === undefined || Number.isFinite(entry.time)) &&
    (entry?.code === undefined || Number.isInteger(entry.code)) &&
    (entry?.seconds === undefined || Number.isFinite(entry.seconds)) && typeof entry?.cwd === 'string' && entry.cwd.length <= 4096 &&
    typeof entry.text === 'string' && entry.text.length <= 4096 && /^\S/u.test(entry.text) &&
    !/[\x00-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u.test(entry.text)
}
export const entryKey = (e: Entry) => JSON.stringify([e.text, e.cwd])

// 只在 OSC 133 B 到 C 之间读取普通屏幕的回显，不监听按键。目录以提示符出现时为准。
export function beginCommand(t: CommandTerminal, getCwd: () => string | Promise<string | undefined>) {
  if (!enabled) return
  const marker = t.registerMarker()
  if (!marker) return
  const column = t.buffer.active.cursorX
  const width = t.cols
  const epoch = generation
  let entry: Entry | undefined
  const directory = getCwd()
  return {
    dispose: () => marker.dispose(),
    complete: (code: string) => {
      if (!entry || !entry.time || !/^\d{1,5}$/.test(code)) return
      entry.seconds = Math.floor((Date.now() - entry.time) / 1000)
      entry.code = Number(code)
      if (recent.includes(entry)) {
        // useSyncExternalStore 通过引用判断变化，内存模式也要发布新数组。
        recent = [...recent]
        publish()
      }
    },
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
      const ordinal = ++sequence
      entry = { text, time: Date.now(), cwd: '' }
      const cwd = await directory ?? ''
      entry.cwd = cwd
      if (!enabled || epoch !== generation || before !== cleared || !allowed(entry)) return
      let index = 0
      while (index < recent.length && (order.get(recent[index]) ?? 0) > ordinal) {
        if (recent[index].text === text && recent[index].cwd === cwd) return
        index++
      }
      order.set(entry, ordinal)
      recent = recent.filter((e) => e.text !== text || e.cwd !== cwd)
      recent.splice(index, 0, entry)
      if (recent.length > 500) recent.pop()
      publish()
    }
  }
}
