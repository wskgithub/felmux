import type { Terminal } from '@xterm/xterm'

// Count parsed batches and vertical progress without scanning text or cells.
// A prompt, sporadic keystrokes and a blinking cursor should stay inexpensive.
export class OutputBurst {
  private start = -Infinity
  private batches = 0

  constructor(private row: number) {}

  update(now: number, row: number) {
    if (now - this.start >= 200) {
      this.start = now
      this.batches = 0
    }
    const advanced = row - this.row
    this.row = row
    return advanced >= 8 || ++this.batches >= 8
  }
}

export function watchGpuDemand(term: Terminal, promote: () => void) {
  const buffer = term.buffer
  const row = () => buffer.normal.baseY + buffer.normal.cursorY
  const burst = new OutputBurst(row())
  const demanding = () => buffer.active.type === 'alternate' || buffer.normal.viewportY < buffer.normal.baseY
  if (demanding()) {
    promote()
    return
  }
  const check = () => {
    if (demanding()) promote()
  }
  const change = buffer.onBufferChange(check)
  const scroll = term.onScroll(check)
  const parsed = term.onWriteParsed(() => {
    if (burst.update(performance.now(), row())) promote()
  })
  return () => {
    change.dispose()
    scroll.dispose()
    parsed.dispose()
  }
}
