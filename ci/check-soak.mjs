import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export function validateSoak(text, seconds, native) {
  assert.ok(Number.isInteger(seconds) && seconds > 0 && seconds <= 86400, 'invalid duration')
  const rows = text
    .split('\n')
    .filter((line) => /^(?:PLUGIN_LOAD_START|PLUGIN_LOAD_SAMPLE|E2E_PLUGIN_LOAD_RESULT) /.test(line))
  function read(line, key) {
    assert.ok(line?.startsWith(key + ' '), 'missing or misplaced ' + key)
    return JSON.parse(line.slice(key.length + 1))
  }
  const start = read(rows.shift(), 'PLUGIN_LOAD_START')
  const result = read(rows.pop(), 'E2E_PLUGIN_LOAD_RESULT')
  const samples = rows.map((line) => read(line, 'PLUGIN_LOAD_SAMPLE'))
  for (const phase of [start, result]) {
    assert.equal(phase.installed, 50)
    assert.equal(phase.count, 10)
  }
  if (native) assert.equal(start.transport, 'rust')
  assert.equal(result.ok, true)
  assert.equal(result.n, samples.length)
  const maxGap = (seconds > 120 ? 60000 : 3000) + 15000
  let previous = -1
  for (const [index, sample] of samples.entries()) {
    assert.equal(sample.n, index + 1)
    assert.ok(
      Number.isSafeInteger(sample.elapsed) &&
        sample.elapsed > previous &&
        sample.elapsed - previous <= maxGap,
      'invalid heartbeat interval'
    )
    if (native)
      assert.ok(Number.isSafeInteger(sample.nativeBytes) && sample.nativeBytes > 0, 'missing native output')
    previous = sample.elapsed
  }
  assert.ok(
    previous >= seconds * 1000 && Number.isSafeInteger(result.elapsed) && result.elapsed >= previous,
    'incomplete run'
  )
  return { start, result, samples }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , dir, seconds] = process.argv
  const native = process.env.TM_SOAK_TRANSPORT === '1' && process.env.TERM_MANAGER_CORE === 'rust'
  const report = validateSoak(readFileSync(join(dir, 'console.log'), 'utf8'), Number(seconds), native)
  writeFileSync(join(dir, 'report.json'), JSON.stringify(report, null, 2) + '\n')
}
