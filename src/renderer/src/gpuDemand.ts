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

export function watchGpuDemand(term: Terminal, promote: () => void, software = false) {
  const buffer = term.buffer
  const row = () => buffer.normal.baseY + buffer.normal.cursorY
  const burst = new OutputBurst(row())
  const demanding = () => buffer.active.type === 'alternate' || (!software && buffer.normal.viewportY < buffer.normal.baseY)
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
    if (burst.update(performance.now(), row()) && (!software || buffer.normal.viewportY === buffer.normal.baseY)) promote()
  })
  return () => {
    change.dispose()
    scroll.dispose()
    parsed.dispose()
  }
}

// Software rasterizers can handle prompt edits efficiently, but repainting a
// full grid while scrolling is expensive. Never infer this from the OS or a
// missing extension. Unidentified devices keep their usual rendering path.
export function softwareRenderer(gl: WebGL2RenderingContext) {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return !!info && /swiftshader|llvmpipe|softpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
}

// Return to the normal demand policy after reading history. Rebuilding the
// software GL context on a timer would stall the next tab switch, even when
// the prompt stays idle. A new burst or full-screen program can promote again.
export function watchSoftwareActivity(term: Terminal, release: () => void) {
  const quietMs = 1500
  let lastWrite = performance.now()
  let timer: number | undefined
  let released = false
  const stop = () => {
    window.clearTimeout(timer)
    timer = undefined
  }
  const drop = () => {
    if (released) return
    released = true
    stop()
    release()
  }
  const checkIdle = () => {
    timer = undefined
    if (released || term.buffer.active.type !== 'normal') return
    const remaining = quietMs - (performance.now() - lastWrite)
    if (remaining > 0) timer = window.setTimeout(checkIdle, Math.ceil(remaining))
    else drop()
  }
  const checkPosition = () => {
    const b = term.buffer.active
    if (b.type === 'normal' && b.baseY - b.viewportY >= 3) drop()
  }
  const reset = () => {
    stop()
    lastWrite = performance.now()
    checkPosition()
    checkIdle()
  }
  // One timer per visible software context, even at thousands of writes/s.
  const parsed = term.onWriteParsed(() => { lastWrite = performance.now() })
  const scroll = term.onScroll(checkPosition)
  const change = term.buffer.onBufferChange(reset)
  reset()
  return () => {
    stop()
    scroll.dispose()
    change.dispose()
    parsed.dispose()
  }
}
