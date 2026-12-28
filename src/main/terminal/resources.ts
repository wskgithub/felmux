import { execFile } from 'node:child_process'
import type { BackgroundTerm } from '../../shared/types'

// 仅后台列表显式请求时取一份 Linux 进程树，不读取参数或环境。
export async function resourceSnapshot() {
  const text = await new Promise<string>((resolve) => {
    execFile('ps', ['-e', '-o', 'pid=,ppid=,etimes=,rss=,pcpu='],
      { timeout: 1200, maxBuffer: 2 << 20, env: { ...process.env, LC_ALL: 'C' } },
      (error, stdout) => resolve(error ? '' : stdout))
  })
  const values = new Map<number, number[]>()
  const children = new Map<number, number[]>()
  for (const row of text.split('\n')) {
    const [pid, parent, age, rss, cpu] = row.trim().split(/\s+/).map(Number)
    if (!pid || ![parent, age, rss, cpu].every(Number.isFinite)) continue
    values.set(pid, [age, rss, cpu])
    const list = children.get(parent) ?? []
    list.push(pid)
    children.set(parent, list)
  }
  return (roots: number[]): BackgroundTerm['resources'] => {
    const seen = new Set<number>()
    let seconds = 0
    let kib = 0
    let percent = 0
    const stack = [...roots]
    while (stack.length) {
      const id = stack.pop()!
      const item = values.get(id)
      if (!item || seen.has(id)) continue
      seen.add(id)
      seconds = Math.max(seconds, item[0])
      kib += item[1]
      percent += item[2]
      stack.push(...(children.get(id) ?? []))
    }
    return seen.size ? { seconds, kib, percent } : undefined
  }
}
