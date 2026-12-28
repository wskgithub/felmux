import type { TransportCodec } from './nativeTransport'
// 还原 tmux 控制协议 %output 负载中的八进制转义（\033、\015 等，tmux 恒发 3 位）。
// 字节级操作：除转义外的字节原样保留——其中包括 tmux 未转义、按事件边界
// 拆开的 UTF-8 残段（见 TmuxBackend.emitOutput，需按 pane 重组后再解码）
function unescapeBytes(buf: Buffer): Buffer {
  if (!buf.includes(0x5c)) return buf
  // 负载是已消费帧的独占子区间。转义每 4 字节缩至 1 字节，可原地压缩。
  let written = 0
  const oct = (b: number | undefined): boolean => b !== undefined && b >= 0x30 && b <= 0x37
  for (let i = 0; i < buf.length;) {
    if (buf[i] === 0x5c && oct(buf[i + 1]) && oct(buf[i + 2]) && oct(buf[i + 3])) {
      buf[written++] = ((buf[i + 1]! - 0x30) << 6) | ((buf[i + 2]! - 0x30) << 3) | (buf[i + 3]! - 0x30)
      i += 4
    } else {
      buf[written++] = buf[i]!
      i++
    }
  }
  return buf.subarray(0, written)
}

// "%output " 的字节前缀（onData 里做字节级行分发用）
const OUT_PREFIX = Buffer.from('%output ')

// 必须在处理完每条控制回执后重新读取 inBlock，同一块里可能包含下一条命令。
export class ControlStream {
  constructor(
    private codec: TransportCodec | null,
    private inBlock: () => boolean,
    private onLine: (line: string) => void,
    private emitOutput: (pane: string, payload: Buffer, inspectModes: boolean) => void
  ) {}
  reset() {
    this.frameParts.length = 0
  }
  /** 行帧缓冲（字节级）：tmux 负载含未经转义的原样 UTF-8，先按 0x0A 分行再谈解码
      （多字节字符的组成字节均 ≥0x80，不可能与帧分隔符混淆） */
  private frameParts: Buffer[] = []
  private readonly runs = new Uint32Array(4 * 128)
  nativeBytes = 0
  get transport() {
    return this.codec ? 'rust' : 'typescript'
  }
  accept(chunk: Buffer): void {
    // 字节级行帧：帧缓冲绝不做字符串解码（解码只在「整行非 %output」与
    // 「按 pane 重组后的负载」两个安全位置发生）
    // 合并同一读取批次中连续的同窗格输出，控制帧、窗格切换均先冲刷。
    let pane = ''
    let inspectModes = false
    const parts: Buffer[] = []
    const flush = () => {
      if (!parts.length) return
      this.emitOutput(pane, parts.length === 1 ? parts[0] : Buffer.concat(parts), inspectModes)
      inspectModes = false
      parts.length = 0
    }
    // 长帧跨多次读取时只扫描新字节，到换行再拼一次，避免反复复制和扫描整个前缀。
    let start = 0
    let idx: number
    while (start < chunk.length) {
      // Rust consumes only complete %output runs. Replies (including capture-pane text
      // resembling protocol frames), cut frames and short reads use the reference path.
      if (
        this.codec &&
        !this.inBlock() &&
        !this.frameParts.length &&
        chunk.length - start >= 512 &&
        chunk[start] === 37
      ) {
        const input = start === 0 ? chunk : chunk.subarray(start)
        const count = this.codec.decode(input, this.runs)
        if (count) {
          let offset = 0
          for (let i = 0; i < count * 4; i += 4) {
            const next = '%' + this.runs[i]
            if (pane !== next) flush()
            pane = next
            inspectModes ||= !!this.runs[i + 3]
            parts.push(input.subarray(offset, offset + this.runs[i + 2]))
            offset = this.runs[i + 1]
          }
          start += offset
          this.nativeBytes += offset
          continue
        }
      }
      idx = chunk.indexOf(0x0a, start)
      if (idx < 0) break
      let lineBytes = chunk.subarray(start, idx)
      start = idx + 1
      if (this.frameParts.length) {
        this.frameParts.push(lineBytes)
        lineBytes = Buffer.concat(this.frameParts)
        this.frameParts.length = 0
      }
      if (!this.inBlock() && lineBytes.subarray(0, 8).equals(OUT_PREFIX)) {
        // %output <pane> <payload>：payload 保持字节，交 pane 级重组解码
        const rest = lineBytes.subarray(8)
        const sp = rest.indexOf(0x20)
        if (sp !== -1) {
          const next = rest.subarray(0, sp).toString()
          if (pane !== next) flush()
          pane = next
          inspectModes = true
          parts.push(unescapeBytes(rest.subarray(sp + 1)))
        }
      } else {
        // 回执/事件行是 tmux 生成的完整文本行（无跨行多字节问题），整行解码安全
        flush()
        this.onLine(lineBytes.toString('utf8'))
      }
    }
    if (start < chunk.length) this.frameParts.push(chunk.subarray(start))
    flush()
  }
}
