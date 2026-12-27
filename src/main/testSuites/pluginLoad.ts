import { app, type BrowserWindow } from 'electron'
import { readFile } from 'node:fs/promises'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { argvFlag, delay, snapshotMetrics, waitUntil } from './helpers'
import type { SuiteContext } from './context'

export function seedLoad(data: string) {
  const dir = join(data, 'plugin-packages')
  mkdirSync(dir, { recursive: true })
  for (let i = 0; i < 50; i++) {
    const id = 'sample-' + i
    const manifest = {
      apiVersion: 2,
      id,
      name: id,
      entry: 'main.js',
      version: '1.0.0',
      ...(i >= 10 ? { panel: { title: id } } : {})
    }
    const script = `const tm=termManager.init('${id}')
    tm.on('language-changed',()=>{})
    const tick=()=>tm.statusbar.setItem('pulse',{text:'${id} '+Math.floor(Date.now()/1000)})
    tick()
    setInterval(tick,5000)
    /*${'x'.repeat(64000)}*/`
    writeFileSync(
      join(dir, id + '.tmplugin'),
      JSON.stringify({ format: 1, files: { 'manifest.json': JSON.stringify(manifest), 'main.js': script } })
    )
  }
}

// Summing all working sets counts shared Electron libraries repeatedly.
export async function pssMiB() {
  try {
    const pages = await Promise.all(
      app.getAppMetrics().map(async ({ pid }) => {
        const stat = await readFile('/proc/' + pid + '/smaps_rollup', 'utf8')
        const kb = Number(stat.match(/^Pss:\s+(\d+)/m)?.[1])
        if (!Number.isFinite(kb)) throw Error('PSS')
        return kb
      })
    )
    return Math.round(pages.reduce((a, b) => a + b, 0) / 102.4) / 10
  } catch {
    return null
  }
}
// Check individual identities as well as the count. A duplicate registration
// must not hide another plugin that stopped responding.
export async function verifyLoad(win: BrowserWindow, ctx: SuiteContext, safe = false) {
  const installed = ctx.plugins.list().filter((p) => p.packageDigest).length
  if (installed !== (safe ? 0 : 50)) throw Error('unexpected package count')
  const active = safe ? 0 : 10
  const ok = await win.webContents.executeJavaScript(`(() => {
    const frames = document.querySelectorAll('iframe[title^="plugin:sample-"]')
    const items = [...document.querySelectorAll('.statusbar-item')].map(el=>el.textContent.trim().split(' '))
    return frames.length===${active} && items.length===${active} &&
      Array.from({length:${active}},(_,i)=>'sample-'+i).every(id =>
        [...frames].some(f=>f.title==='plugin:'+id) &&
        items.some(([name, time])=>name===id && Math.abs(+time-Date.now()/1000)<90))
  })()`)
  if (!ok) throw Error('plugin heartbeat')
  return { installed, active }
}

export async function runPluginLoad(win: BrowserWindow, ctx: SuiteContext) {
  const duration = Number(argvFlag('--e2e-plugin-load') || 6) * 1000
  if (!Number.isFinite(duration) || duration < 0 || duration > 86400000) throw Error('duration')
  const js = <T = boolean>(s: string): Promise<T> => win.webContents.executeJavaScript(s, true)
  const safe = process.argv.includes('--safe-plugins')
  const count = safe ? 0 : 10
  if (
    !(await waitUntil(
      () =>
        js(`window.__e2eIds().length===1 && document.querySelectorAll('.statusbar-item').length===${count}`),
      12000,
      100
    ))
  )
    throw Error('plugin startup')
  const startupMs = Math.round(process.uptime() * 1000)
  const { installed } = await verifyLoad(win, ctx, safe)
  const pane = await js<string>('window.__e2eIds()[0]')
  const started = performance.now()
  let n = 0,
    peak = 0
  const transport = process.env.TM_SOAK_TRANSPORT === '1'
  console.log(
    'PLUGIN_LOAD_START',
    JSON.stringify({ installed, startupMs, count, transport: ctx.backend.transport })
  )
  for (;;) {
    const marker = 'ALIVE-' + ++n
    const before = ctx.backend.nativeBytes
    const load = transport ? "printf '\\033[32m%08192d\\033[0m\\n' 1; " : ''
    ctx.backend.write(pane, load + 'echo ALIVE-""' + n + '\r')
    if (!(await waitUntil(() => js("window.__e2ePaneHas(0,'" + marker + "')"), 6000, 50)))
      throw Error('terminal unresponsive')
    await verifyLoad(win, ctx, safe)
    const nativeBytes = ctx.backend.nativeBytes - before
    if (transport && ctx.backend.transport === 'rust' && !nativeBytes) throw Error('native transport idle')
    const metrics = { ...snapshotMetrics(), pssMiB: await pssMiB(), nativeBytes }
    peak = Math.max(peak, metrics.memMb)
    const elapsed = Math.round(performance.now() - started)
    console.log('PLUGIN_LOAD_SAMPLE', JSON.stringify({ n, elapsed, ...metrics }))
    if (elapsed >= duration) break
    await delay(Math.min(duration > 120000 ? 60000 : 3000, duration - elapsed))
  }
  console.log(
    'E2E_PLUGIN_LOAD_RESULT',
    JSON.stringify({
      ok: true,
      installed,
      count,
      n,
      startupMs,
      peak,
      elapsed: Math.round(performance.now() - started)
    })
  )
  await ctx.backend.dispose()
  app.exit(0)
}
