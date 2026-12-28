import { tr } from '../../../shared/i18n'
import type { Terminal, IMarker } from '@xterm/xterm'

// 只导出还在缓冲中的文本，不重播控制序列。保留硬换行，合并终端自动折行。
function range(t: Terminal, start: number, end: number, limit: number) {
  const b = t.buffer.active
  const lines: string[] = []
  let length = 0
  for (let i = start; i < end; i++) {
    const row = b.getLine(i)
    if (!row) throw Error(tr('内容已滚出缓冲区'))
    const wrapped = i + 1 < end && b.getLine(i + 1)?.isWrapped
    const s = row.translateToString(!wrapped) + (wrapped ? '' : '\n')
    length += s.length
    if (length > limit) throw Error(tr('输出过长，请选择部分文本'))
    lines.push(s)
  }
  return lines.join('').replace(/\n+$/, '')
}

export function transcript(t: Terminal, preview = false) {
  const b = t.buffer.active
  const end = Math.min(b.length, Math.max(b.baseY + b.cursorY + 1, b.type === 'alternate' ? b.length : 0))
  return range(t, preview ? Math.max(0, end - 6) : 0, preview ? end : b.length, 8 << 20)
}

interface Span { start: IMarker; end?: IMarker; column: number }
const outputs = new WeakMap<Terminal, Span>()
export function trackOutput(t: Terminal, event: string) {
  const span = outputs.get(t)
  if (event === 'C') {
    span?.start.dispose()
    span?.end?.dispose()
    outputs.delete(t)
    const start = t.registerMarker()
    if (start) outputs.set(t, { start, column: 0 })
  } else if (event === 'D' && span && !span.end) {
    span.end = t.registerMarker()
    span.column = t.buffer.active.cursorX
  }
}

// A command can start on row zero with no preceding prompt marker.
// Protect its output even if there is no navigable command line.
export function hasOutputMarker(t: Terminal) {
  const span = outputs.get(t)
  return !!span && !span.start.isDisposed && !span.end?.isDisposed
}

export function lastOutput(t: Terminal) {
  const span = outputs.get(t)
  if (t.buffer.active.type !== 'normal' || !span?.end || span.start.isDisposed || span.end.isDisposed)
    throw Error(tr('需要启用 Shell 命令标记并在当前窗格完成一条命令，且输出未被裁剪。'))
  const end = span.end.line
  const lines = range(t, span.start.line, end, 4 << 20)
  const tail = t.buffer.normal.getLine(end)?.translateToString(true, 0, span.column) ?? ''
  return [lines, span.column ? tail : ''].filter(Boolean).join('\n')
}

// 暂停跟随只固定阅读位置。真实输出继续进入 xterm，滚动后重新定位锚点。
export function holdPosition(t: Terminal) {
  const b = t.buffer.normal
  const anchor = () => t.registerMarker(b.viewportY - b.baseY - b.cursorY)
  let marker = anchor()
  let base = b.baseY
  const sub = t.onScroll(() => {
    if (t.buffer.active !== b || b.viewportY === b.baseY || base !== b.baseY) return
    marker?.dispose()
    marker = anchor()
  })
  const parsed = t.onWriteParsed(() => {
    if (t.buffer.active !== b) return
    base = b.baseY
    const y = !marker || marker.isDisposed ? 0 : marker.line
    if (b.viewportY !== y) t.scrollToLine(y)
  })
  return () => { sub.dispose(); parsed.dispose(); marker?.dispose() }
}
