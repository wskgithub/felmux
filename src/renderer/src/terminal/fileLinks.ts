import type { IBuffer, ILink, ILinkProvider } from '@xterm/xterm'

import { isFileLink } from '../../../shared/fileLink'

export function fileTokens(line: string) {
  // Spaces inside quotes and shell-escaped spaces belong to the filename.
  const tokens =
    /(?:^|[\s([{<，：（“‘])(?:"([^"]+)"|'([^']+)'|\x60([^\x60]+)\x60|((?:\\ |[^\s"'<>‘’“”\x60，；。？！：（(\[{])+))/gu
  const result: { start: number; end: number; text: string }[] = []
  for (const m of line.matchAll(tokens)) {
    const raw = m[1] ?? m[2] ?? m[3] ?? m[4]
    const start = m.index! + m[0].length - raw.length - (m[4] ? 0 : 1)
    const value = m[4] ? raw.replace(/[.,;:!?)\]}）]+$/, '') : raw
    const text = value.replace(/\\ /g, ' ')
    if (isFileLink(text)) result.push({ start, end: start + value.length - 1, text })
  }
  return result
}

// xterm indexes cells, while JS indexes UTF-16. Map the hovered logical line once,
// including wide characters, combining sequences and soft wraps. Never probe disk on hover.
export function fileLinks(buffer: IBuffer, y: number, activate: ILink['activate']): ILink[] {
  let first = y - 1
  let remaining = 8192
  while (first > 0 && buffer.getLine(first)?.isWrapped) {
    first--
    remaining -= buffer.getLine(first)?.length ?? 0
    if (remaining <= 0) return []
  }
  let text = ''
  const cells: number[] = []
  const cell = buffer.getNullCell()
  const cols = buffer.getLine(first)?.length
  if (!cols) return []
  for (let row = first; ; row++) {
    const line = buffer.getLine(row)
    if (!line || line.length !== cols || (row - first + 1) * cols > 8192) return []
    const next = buffer.getLine(row + 1)
    for (let col = 0; col < cols; col++) {
      line.getCell(col, cell)
      if (!cell.getWidth()) continue
      const chars = cell.getChars()
      // A double-width glyph at the margin leaves an unused cell on the previous row.
      if (!chars && col === cols - 1 && next?.isWrapped && next.getCell(0)?.getWidth() === 2) continue
      text += chars || ' '
      for (let n = chars.length || 1; n; n--) cells.push(row * cols + col)
    }
    if (!next?.isWrapped) break
  }
  const point = (n: number) => ({ x: (n % cols) + 1, y: Math.floor(n / cols) + 1 })
  return fileTokens(text).map(({ start, end, text }) => {
    const range = { start: point(cells[start]), end: point(cells[end]) }
    if (
      buffer
        .getLine(range.end.y - 1)
        ?.getCell(range.end.x - 1)
        ?.getWidth() === 2
    )
      range.end.x++
    return { text, range, activate }
  })
}

export function fileLinkProvider(buffer: () => IBuffer, activate: ILink['activate']): ILinkProvider {
  return { provideLinks: (y, done) => done(fileLinks(buffer(), y, activate)) }
}
