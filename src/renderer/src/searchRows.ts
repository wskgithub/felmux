export interface ReadableLine {
  isWrapped: boolean
  translateToString(trimRight?: boolean, startColumn?: number): string
}

interface SearchBuffer {
  length: number
  type: 'normal' | 'alternate'
  getLine(row: number): ReadableLine | undefined
}

export interface Row {
  text: string
  line?: number
  screen?: string
  occurrence?: number
}

export function readLine(buffer: SearchBuffer, i: number) {
  let text = buffer.getLine(i)?.translateToString(true) ?? ''
  let end = i
  // 软折行的数目取决于窗格宽度。空行也计入遍历上限，防止异常回滚区拖住界面。
  while (text.length < 4096 && end < i + 4095) {
    const next = buffer.getLine(end + 1)
    if (!next?.isWrapped) break
    text += next.translateToString(true)
    end++
  }
  return { text: text.slice(0, 4096), end }
}

export function* terminalRows(term: { buffer: { normal: SearchBuffer; active: SearchBuffer } }, commands?: number[]): Generator<Row> {
  const { normal, active } = term.buffer
  if (commands) {
    // 命令标记最多 500 个。直接访问标记，避免同步扫描最多一百万行的回滚区。
    for (const i of [...new Set(commands)].sort((a, b) => b - a)) {
      if (i < 0 || i >= normal.length) continue
      yield { text: readLine(normal, i).text, line: i, screen: normal.type }
    }
    return
  }
  const buffers = active.type === 'alternate' ? [active, normal] : [normal]
  for (const buffer of buffers) {
    for (let i = buffer.length - 1; i >= 0; i--) {
      if (i > 0 && buffer.getLine(i)?.isWrapped) continue
      yield { text: readLine(buffer, i).text, line: i, screen: buffer.type }
    }
  }
}
