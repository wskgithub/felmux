// 前台逐块直送，隐藏终端合并 IPC。重绘、退出等控制消息不能越过排队的文本。
export class OutputQueue {
  private visible = new Set<string>()
  private pending = new Map<string, string[]>()
  private size = 0
  private timer?: ReturnType<typeof setTimeout>
  received = 0
  sent = 0

  constructor(private send: (channel: string, ...args: unknown[]) => void) {}

  setVisible(ids: string[]) {
    this.flush()
    this.visible = new Set(ids)
  }

  forward(channel: string, ...args: unknown[]) {
    const [id, data] = args
    if (channel !== 'term:data' || typeof id !== 'string' || typeof data !== 'string') {
      if (this.size) this.flush()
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
    if (this.size >= 64 * 1024) this.flush()
    else this.timer ??= setTimeout(() => this.flush(), 16)
  }

  flush() {
    clearTimeout(this.timer)
    this.timer = undefined
    for (const [id, chunks] of this.pending) {
      this.sent++
      this.send('term:data', id, chunks.join(''))
    }
    this.pending.clear()
    this.size = 0
  }
}
