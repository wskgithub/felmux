import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import { cpus, freemem, totalmem, loadavg, uptime } from 'node:os'
import { promisify } from 'node:util'
const execute = promisify(execFile)

// Fixed read operations only. No plugin-supplied paths, revision names or flags.
export async function readGit(cwd: string, workbench = false) {
  const run = async (...args: string[]) => {
    try {
      const result = await execute(
        'git',
        [
          '--no-optional-locks',
          '--no-pager',
          '-c',
          'core.fsmonitor=false',
          '-c',
          'color.ui=false',
          '-c',
          'core.quotePath=false',
          ...args
        ],
        {
          cwd,
          timeout: 3500,
          maxBuffer: 262144,
          encoding: 'utf8',
          env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_NO_LAZY_FETCH: '1' }
        }
      )
      return result.stdout.replace(/\n$/, '')
    } catch (err) {
      if ((err as { code?: string }).code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return '… [256 KiB]'
      throw err
    }
  }
  // The built-in workbench receives unquoted path records. Never derive a preview
  // path by splitting human-readable status on spaces, arrows or newlines.
  const raw = await run(
    'status',
    '--porcelain=v1',
    '--branch',
    '--ignore-submodules=all',
    ...(workbench ? ['-z'] : [])
  )
  const parts = workbench ? raw.split('\0') : []
  const status = parts.shift() ?? raw
  const changes: { code: string; path: string; from?: string }[] = []
  if (workbench && status.startsWith('## ')) {
    for (let i = 0; parts[i]; i++) {
      const code = parts[i].slice(0, 2)
      const path = parts[i].slice(3)
      const from = /[RC]/.test(code) ? parts[++i] : undefined
      changes.push({ code, path, from })
    }
  }
  const root = changes.length ? await run('rev-parse', '--show-toplevel') : undefined
  const history = await run('log', '--no-show-signature', '--oneline', '-12').catch(() => '')
  const diff = await run(
    'diff',
    '--no-ext-diff',
    '--no-textconv',
    '--ignore-submodules=all',
    'HEAD',
    '--'
  ).catch(() => run('diff', '--cached', '--no-ext-diff', '--no-textconv', '--ignore-submodules=all', '--'))
  return { status, history, diff, ...(workbench && { root, changes }) }
}
export async function readSystem() {
  const disk = await statfs('/')
  const cores = cpus()
  let idle = 0,
    ticks = 0
  for (const { times } of cores) {
    idle += times.idle
    ticks += Object.values(times).reduce((a, b) => a + b, 0)
  }
  return {
    cores: cores.length,
    idle,
    ticks,
    free: freemem(),
    total: totalmem(),
    diskFree: disk.bavail * disk.bsize,
    diskTotal: disk.blocks * disk.bsize,
    load: loadavg(),
    uptime: uptime()
  }
}
