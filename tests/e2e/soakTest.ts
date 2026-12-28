import type { BrowserWindow } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import type { TmuxBackend } from '../../src/main/terminal/tmux'

// Sample the same renderer and server for the entire run, with no resets between cycles.
export async function runSoak(win: BrowserWindow, backend: TmuxBackend, active: string,
  tabs: number, seconds: number, metrics: () => { memMb: number; processes: number }) {
  const js = (expr: string) => win.webContents.executeJavaScript(expr)
  const start = performance.now()
  const duration = seconds * 1000
  const initial = metrics()
  let peak = initial.memMb
  let worst = 0
  let cycles = 0
  const ids: string[] = await js('window.__e2eTabIds()')
  const hidden = ids.filter((id) => id !== active)
  while (performance.now() - start < duration) {
    const target = hidden[cycles % hidden.length]
    cycles++
    backend.write(target, 'seq 1000; printf "CYCLE_%d_END\\n" ' + cycles + '\r')
    const samples: number[] = await js('window.__e2eLatency(' + JSON.stringify(active) + ',4)')
    worst = Math.max(worst, ...samples)
    const test = 'window.__e2ePaneHas(window.__e2eIds().indexOf(' + JSON.stringify(target) + '),"CYCLE_' + cycles + '_END")'
    for (let i = 0; i < 50 && !await js(test); i++) await delay(100)
    if (!await js(test) || backend.windowIds().size !== tabs || await js('window.__e2eIds().length') !== tabs)
      throw Error('Missing pane or output in cycle ' + cycles)
    const current = metrics()
    peak = Math.max(peak, current.memMb)
    if (cycles % 12 === 0) console.log('E2E_SOAK_SAMPLE', JSON.stringify({ cycles, ...current, peak, worst }))
    await delay(Math.max(0, Math.min(duration, cycles * 5000) - (performance.now() - start)))
  }
  console.log('E2E_SOAK_RESULT', JSON.stringify({
    elapsed: Math.round((performance.now() - start) / 1000), tabs, cycles, worst, initial, peak, end: metrics()
  }))
}
