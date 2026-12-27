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

// Software rasterizers can handle prompt edits efficiently, but repainting a
// full grid while scrolling is expensive. Never infer this from the OS or a
// missing extension. Unidentified devices keep their usual rendering path.
export function softwareRenderer(gl: WebGL2RenderingContext) {
  const info = gl.getExtension('WEBGL_debug_renderer_info')
  return !!info && /swiftshader|llvmpipe|softpipe/i.test(gl.getParameter(info.UNMASKED_RENDERER_WEBGL))
}

export function watchHistory(term: Terminal, setReading: (reading: boolean) => void) {
  let reading = false
  let timer: number | undefined
  const update = () => {
    const buffer = term.buffer.active
    const distance = buffer.type === 'normal' ? buffer.baseY - buffer.viewportY : 0
    if (distance > 0) {
      window.clearTimeout(timer)
      timer = undefined
      // A one-line adjustment or transient resize need not swap renderers.
      if (!reading && distance >= 3) {
        reading = true
        setReading(true)
      }
    } else if (reading && timer === undefined) {
      // Do not restart the timer for each incoming line at the bottom.
      timer = window.setTimeout(() => {
        timer = undefined
        reading = false
        setReading(false)
      }, 200)
    }
  }
  const scroll = term.onScroll(update)
  const change = term.buffer.onBufferChange(update)
  update()
  return () => {
    window.clearTimeout(timer)
    scroll.dispose()
    change.dispose()
  }
}
