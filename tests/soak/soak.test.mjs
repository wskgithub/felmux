import assert from 'node:assert/strict'
import { test } from 'node:test'
import { validateSoak } from '../../ci/check-soak.mjs'

const load = { installed: 50, count: 10 }
const line = (tag, row) => tag + ' ' + JSON.stringify(row)
const sample = (n, elapsed, nativeBytes = 8192) => line('PLUGIN_LOAD_SAMPLE', { n, elapsed, nativeBytes })
const record = [
  line('PLUGIN_LOAD_START', { ...load, transport: 'rust' }),
  sample(1, 33),
  sample(2, 3042),
  line('E2E_PLUGIN_LOAD_RESULT', { ...load, ok: true, n: 2, elapsed: 3044 })
]
const validate = (lines, native = true) => validateSoak(lines.join('\n'), 3, native)
test('长测须覆盖真实心跳、负载、样本顺序和最后一轮原生输出', () => {
  assert.equal(validate(record).samples.length, 2)
  for (const [index, bad] of [
    [0, line('PLUGIN_LOAD_START', { ...load, transport: 'typescript' })],
    [1, sample(1, 3300)],
    [2, sample(3, 3020)],
    [2, sample(2, 3042, 0)],
    [2, sample(2, 1800)],
    [2, sample(2, 33000)],
    [3, line('E2E_PLUGIN_LOAD_RESULT', { ...load, ok: true, n: 2, elapsed: 3044, installed: 10 })]
  ])
    assert.throws(() => validate(record.with(index, bad)))
  assert.throws(() => validate(record.slice(0, 3)))
  assert.throws(() => validate([...record, record[3]]))
  assert.equal(validate(record.with(2, sample(2, 3042, 0)), false).result.ok, true)
})

test('十分钟持续输出测试不能退回每分钟一次的稀疏采样', () => {
  const sparse = [
    record[0],
    ...Array.from({ length: 10 }, (_, i) => sample(i + 1, (i + 1) * 60000)),
    line('E2E_PLUGIN_LOAD_RESULT', { ...load, ok: true, n: 10, elapsed: 600000 })
  ]
  assert.throws(() => validateSoak(sparse.join('\n'), 600, true), /heartbeat interval/)
})
