// Live views prefer a bounded recent tail over blocking the terminal's renderer.
// One queue per (plugin, tab), regardless of how many callbacks share the bridge.
const LIMIT = 65536
export class PluginOutput {
  private chunks: string[] = []
  private size = 0
  private dropped = 0
  private timer?: ReturnType<typeof setTimeout>
  constructor(private deliver: (text: string, dropped: number) => void) {}
  push(text: string) {
    if (!text) return
    this.chunks.push(text)
    this.size += text.length
    while (this.size > LIMIT) {
      const first = this.chunks[0]
      const cut = Math.min(first.length, this.size - LIMIT)
      if (first.length === cut) this.chunks.shift()
      else this.chunks[0] = first.slice(cut)
      this.size -= cut
      this.dropped += cut
    }
    if (!this.timer) this.timer = setTimeout(() => this.flush(), 40)
  }
  flush() {
    const data = this.chunks.join('')
    const dropped = this.dropped
    this.dispose()
    if (data) {
      const skip = dropped && /^[\uDC00-\uDFFF]/.test(data) ? 1 : 0
      this.deliver(data.slice(skip), dropped + skip)
    }
  }
  dispose() {
    clearTimeout(this.timer)
    this.timer = undefined
    this.chunks = []
    this.size = this.dropped = 0
  }
}
