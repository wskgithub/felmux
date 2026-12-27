// Pair one baseline log with one candidate log for each alternating run.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { 'min-p95': { type: 'string' } }
})
const target = values['min-p95'] === undefined ? undefined : Number(values['min-p95'])
if (target !== undefined)
  assert.ok(target >= 0 && target <= 100 && values['min-p95'].trim(), 'Invalid target')
assert.ok(positionals.length && positionals.length % 2 === 0, 'Expected pairs of baseline and candidate logs')

function read(path) {
  const lines = readFileSync(path, 'utf8').split('\n')
  function record(tag) {
    const matches = lines.filter((line) => line.startsWith(tag + ' '))
    assert.equal(matches.length, 1, path + ' missing or duplicate ' + tag)
    return JSON.parse(matches[0].slice(tag.length + 1))
  }
  const s = record('E2E_STRESS')
  const p = record('E2E_PERF')
  const result = record('E2E_RESULT')
  assert.ok(s.finished && s.tabs === 100 && s.lines === 1200000 && s.echo.count === 1000, path)
  assert.deepEqual(s.plugins, { installed: 50, active: 10 }, path)
  assert.deepEqual(s.streams, Array(2).fill({ rows: 600000, errors: 0 }), path)
  assert.ok(result.createdTabs === 99 && result.guiKeystrokeOk && result.guiMethod === 'xtest', path)
  assert.deepEqual(result.errors, [], path)
  const metrics = {
    p50: s.echo.p50,
    p95: s.echo.p95,
    p99: s.echo.p99,
    keydownMs: p.keydownMs,
    inputMs: p.inputMs,
    mainCpuMs: p.mainCpuMs,
    rendererCpuMs: p.rendererCpuMs,
    tabReadyP95: p.tabReadyP95,
    warmSwitchP95: p.warmSwitchP95,
    scrollFrameP95: p.scrollFrameP95,
    electronPssMiB: p.electronPssMiB
  }
  for (const [key, value] of Object.entries(metrics)) {
    if (value === null && ['rendererCpuMs', 'electronPssMiB'].includes(key)) continue
    assert.ok(Number.isFinite(value) && value > 0, path + ' invalid ' + key)
  }
  assert.ok(s.echo.p50 <= s.echo.p95 && s.echo.p95 <= s.echo.p99 && s.echo.p99 <= s.echo.max, path)
  assert.ok(Number.isInteger(s.echo.above50) && s.echo.above50 >= 0, path)
  return { path, metrics, native: s.nativeBytes > 0, max: s.echo.max, above50: s.echo.above50 }
}

const runs = positionals.map(read)
const baseline = runs.filter((_, i) => i % 2 === 0)
const candidate = runs.filter((_, i) => i % 2 === 1)
for (const group of [baseline, candidate]) {
  assert.ok(
    group.every((r) => r.native === group[0].native),
    'Mixed transports within a group'
  )
}
const summary = {}
for (const key of Object.keys(runs[0].metrics)) {
  if (runs.some((r) => r.metrics[key] === null)) {
    summary[key] = null
    continue
  }
  const mean = (group) => group.reduce((sum, r) => sum + r.metrics[key], 0) / group.length
  const before = mean(baseline)
  const after = mean(candidate)
  summary[key] = { before, after, reductionPct: 100 * (1 - after / before) }
}
console.log(JSON.stringify({ pairs: baseline.length, summary, runs }, null, 2))
if (target !== undefined && summary.p95.reductionPct < target) {
  console.error('Echo P95 reduction below ' + target + '%')
  process.exitCode = 1
}
