// 前台逐块直送，隐藏终端合并 IPC。重绘、退出等控制消息不能越过排队的文本。
export class OutputQueue {
  private visible = new Set<string>()
  private pending = new Map<string, string[]>()
  private size = 0
  private timer?: ReturnType<typeof setTimeout>
  private waiting = new Map<string, { token: number; time: number }>()
  private sequence = 0
  parsed(id: string, token: number) {
    if (this.waiting.get(id)?.token === token) this.waiting.delete(id)
  }
  received = 0
  sent = 0

  constructor(private send: (channel: string, ...args: unknown[]) => void) {}

  // The very first shell may emit data before the renderer subscribes.
  // Preserve control messages in the same FIFO. For a noisy shell, let the
  // pipe provide backpressure until the renderer has mounted.
  private startup?: {
    events: [string, ...unknown[]][]
    units: number
    pause: () => () => void
    resume?: () => void
  }

  beginStartup(pause: () => () => void) {
    if (this.startup) throw new Error('Startup output is already buffered')
    this.startup = { events: [], units: 0, pause }
  }

  finishStartup(deliver = true) {
    const startup = this.startup
    this.startup = undefined
    if (!startup) return
    try {
      if (deliver) for (const event of startup.events) this.forward(...event)
    } finally {
      startup.resume?.()
    }
  }

  reset() {
    this.finishStartup(false)
    clearTimeout(this.timer)
    this.timer = undefined
    this.waiting.clear()
    this.visible.clear()
    this.pending.clear()
    this.size = 0
  }

  setVisible(ids: string[]) {
    this.flush()
    this.visible = new Set(ids)
    ids.forEach((id) => this.waiting.delete(id))
  }

  forward(channel: string, ...args: unknown[]) {
    const [id, data] = args
    const startup = this.startup
    if (startup) {
      startup.events.push([channel, ...args])
      startup.units += typeof data === 'string' ? data.length : 0
      if (startup.units >= 256 * 1024 || startup.events.length >= 512) {
        startup.resume ??= startup.pause()
      }
      return
    }
    if (channel !== 'term:data' || typeof id !== 'string' || typeof data !== 'string') {
      if (this.size) this.flush()
      if (channel === 'term:exit' && typeof id === 'string') this.waiting.delete(id)
      this.send(channel, ...args)
      return
    }
    this.received++
    if (!this.visible.size || this.visible.has(id)) {
      this.sent++
      this.send(channel, id, data)
      return
    }
    const chunks = this.pending.get(id)
    if (chunks) chunks.push(data)
    else this.pending.set(id, [data])
    this.size += data.length
    if (this.size >= 1024 * 1024) this.flush()
    else this.timer ??= setTimeout(() => this.flush(false), 16)
  }

  flush(force = true) {
    clearTimeout(this.timer)
    this.timer = undefined
    // 慢窗格等待上一批解析完成。控制消息、1 MiB 或 100ms 上限强制排空。
    const now = Date.now()
    for (const [id, chunks] of this.pending) {
      const wait = this.waiting.get(id)
      if (!force && wait && now - wait.time < 100) continue
      this.pending.delete(id)
      const data = chunks.join('')
      this.size -= data.length
      this.sent++
      const token = data.length >= 16384 ? ++this.sequence : undefined
      if (token) this.waiting.set(id, { token, time: now })
      this.send('term:data', id, data, token)
    }
    if (this.pending.size) this.timer = setTimeout(() => this.flush(false), 16)
  }
}
