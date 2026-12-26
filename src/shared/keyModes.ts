// 同一套栈操作用于 xterm 协商与主进程的回放快照。查询不改变状态。
export function setKeyMode(stack: number[], prefix: string, value: number, mode = 1) {
  if (prefix === '>') {
    if (stack.length >= 32) stack.shift()
    stack.push(value & 31)
  } else if (prefix === '<') {
    stack.length = Math.max(0, stack.length - (value || 1))
    if (!stack.length) stack.push(0)
  } else if (prefix === '=') {
    const old = stack.at(-1) ?? 0
    stack[stack.length - 1] = (mode === 2 ? old | value : mode === 3 ? old & ~value : value) & 31
  }
}

export class KeyModes {
  normal = [0]
  alternate = [0]

  constructor(raw = '') {
    if (!/^\d{1,2}(?:,\d{1,2}){0,31}:\d{1,2}(?:,\d{1,2}){0,31}$/.test(raw)) return
    const [normal, alternate] = raw.split(':').map((s) => s.split(',').map(Number))
    if (normal.concat(alternate).some((n) => n > 31)) return
    this.normal = normal
    this.alternate = alternate
  }

  encode() { return this.normal.join(',') + ':' + this.alternate.join(',') }
  replay(alt: boolean) {
    const stack = alt ? this.alternate : this.normal
    if (stack.length === 1 && !stack[0]) return ''
    return stack.map((n, i) => '\x1b[' + (i ? '>' : '=') + n + 'u').join('')
  }
}
