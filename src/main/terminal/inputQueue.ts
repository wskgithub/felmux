const PASTE_DEBOUNCE_MS = 5
const FLUSH_CHUNK = 2048
const HEX_DIGITS = Buffer.from('0123456789abcdef')
// Reinterpret the same four bytes on both sides, including on big-endian machines.
const OCTAL_WORDS = new Uint32Array(256)
const octets = new Uint8Array(OCTAL_WORDS.buffer)
for (let b = 0; b < 256; b++) {
  octets.set([0x5c, 0x30 + (b >> 6), 0x30 + ((b >> 3) & 7), 0x30 + (b & 7)], b * 4)
}

// 发送和入队时分别核对窗格状态。跨微任务切到只读、后台或断开都必须撤销输入。
export class InputQueue {
  constructor(
    private target: (id: string) => string | undefined,
    private fire: (line: string) => void
  ) {}
  private inputBuffers = new Map<string, Uint8Array[]>()
  private inputTimers = new Map<string, NodeJS.Timeout>()

  clear() {
    for (const timer of this.inputTimers.values()) clearTimeout(timer)
    this.inputTimers.clear()
    this.inputBuffers.clear()
  }
  get pendingPastes() {
    return this.inputTimers.size
  }
  write(id: string, data: string | Uint8Array) {
    if (!this.target(id)) return
    const acc = this.inputBuffers.get(id) ?? []
    acc.push(typeof data === 'string' ? Buffer.from(data) : data)
    this.inputBuffers.set(id, acc)
    if (acc.length !== 1) return
    // Drain interactive input at the end of this turn. An invalidated batch must
    // never flush a new batch created for the same pane after a mode change.
    if (data.length < 128) {
      queueMicrotask(() => {
        if (this.inputBuffers.get(id) === acc) this.flush(id)
      })
    } else {
      this.inputTimers.set(
        id,
        setTimeout(() => this.flush(id), PASTE_DEBOUNCE_MS)
      )
    }
  }

  cancel(id: string): void {
    clearTimeout(this.inputTimers.get(id))
    this.inputTimers.delete(id)
    this.inputBuffers.delete(id)
  }

  flush(id: string) {
    clearTimeout(this.inputTimers.get(id))
    this.inputTimers.delete(id)
    const pane = this.target(id)
    const data = this.inputBuffers.get(id)
    this.inputBuffers.delete(id)
    if (!pane || !data?.length) return
    // Ctrl+J (LF)、Enter (CR) 和传统鼠标的高位坐标都要按原字节送入 PTY。
    // 文本粘贴的换行归一化在渲染层输入源完成。
    const bytes = data.length === 1 && Buffer.isBuffer(data[0]) ? data[0] : Buffer.concat(data)
    // 一次粘贴复用一个分块，避免为每个字节分配正则匹配项和短字符串。
    const encoded = Buffer.allocUnsafe(Math.min(bytes.length, FLUSH_CHUNK) * 4)
    const words =
      bytes.length >= 128
        ? new Uint32Array(encoded.buffer, encoded.byteOffset, encoded.length / 4)
        : undefined
    for (let i = 0; i < bytes.length; i += FLUSH_CHUNK) {
      let n = 0
      const end = Math.min(bytes.length, i + FLUSH_CHUNK)
      // -H 每个字节是一个 tmux 参数。长块改用一个 -l 参数，内容全部编码成
      // 固定三位八进制，避免命令分隔、引号和变量展开。NUL 会截断字符串，仍用 -H。
      if (words && end - i >= 128 && !bytes.subarray(i, end).includes(0)) {
        for (let j = i; j < end; j++) words[j - i] = OCTAL_WORDS[bytes[j]]
        n = (end - i) * 4
        this.fire('send-keys -t ' + pane + ' -l -- "' + encoded.toString('ascii', 0, n) + '"')
      } else {
        for (let j = i; j < end; j++) {
          encoded[n++] = 32
          encoded[n++] = HEX_DIGITS[bytes[j] >> 4]
          encoded[n++] = HEX_DIGITS[bytes[j] & 15]
        }
        this.fire('send-keys -t ' + pane + ' -H' + encoded.toString('ascii', 0, n))
      }
    }
  }
}
