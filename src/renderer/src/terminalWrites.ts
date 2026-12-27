import type { Terminal } from '@xterm/xterm'

type Entry = { data: string; ack: () => void }
type Queue = { pending: Entry[]; units: number }
const SLICE = 8192
const MAX_PENDING = 256 * 1024

// A new task lets keyboard events through without chaining Chromium's nested
// timer delays onto xterm's own setTimeout. Share one channel across all panes.
const tasks: Array<() => void> = []
let channel: MessageChannel | undefined
function defer(task: () => void) {
  if (!channel) {
    channel = new MessageChannel()
    channel.port1.onmessage = () => tasks.shift()?.()
  }
  tasks.push(task)
  channel.port2.postMessage(null)
}

// xterm can yield between writes, but not while parsing one large write.
// Keep at most one slice in flight per pane. The main process assigns a
// completion token only to large batches from hidden panes.
export class TerminalWrites {
  private queues = new WeakMap<Terminal, Queue>()

  constructor(private schedule = defer) {}

  stop(term: Terminal) {
    this.queues.delete(term)
  }

  // On activation, control messages or overload, hand the entire ordered
  // tail to xterm. In-flight slices are already in xterm's FIFO.
  flush(term: Terminal) {
    const queue = this.queues.get(term)
    if (!queue) return
    this.stop(term)
    for (const entry of queue.pending) term.write(entry.data, entry.ack)
  }

  write(term: Terminal, data: string, ack?: () => void) {
    const queue = this.queues.get(term)
    if (!ack || data.length >= MAX_PENDING || (queue && queue.units + data.length >= MAX_PENDING)) {
      if (queue) this.flush(term)
      term.write(data, ack)
    } else if (queue) {
      queue.pending.push({ data, ack })
      queue.units += data.length
    } else if (data.length <= SLICE) {
      term.write(data, ack)
    } else {
      const batch = { pending: [{ data, ack }], units: data.length }
      this.queues.set(term, batch)
      this.next(term, batch)
    }
  }

  private next(term: Terminal, queue: Queue) {
    if (this.queues.get(term) !== queue) return
    const head = queue.pending[0]
    let size = Math.min(SLICE, head.data.length)
    // Count UTF-16 units, never split a surrogate pair.
    if (size < head.data.length && (head.data.charCodeAt(size - 1) & 0xfc00) === 0xd800) size--
    const chunk = head.data.slice(0, size)
    head.data = head.data.slice(size)
    queue.units -= size
    const last = !head.data
    if (last) queue.pending.shift()
    term.write(chunk, () => {
      if (last) head.ack()
      if (this.queues.get(term) !== queue) return
      if (!queue.pending.length) this.stop(term)
      else this.schedule(() => this.next(term, queue))
    })
  }
}

export const terminalWrites = new TerminalWrites()
