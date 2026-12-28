import test from 'node:test'
import assert from 'node:assert/strict'
import { compare } from '../../examples/diff-viewer/compare.mjs'
test('line diff keeps positions, empty files, final newline and CRLF', () => {
  const r = compare('a\nb\nc\n', 'a\r\nnew\r\nc\r\n')
  assert.deepEqual(
    r.rows.map((x) => [x.kind, x.left, x.right]),
    [
      ['same', 1, 1],
      ['del', 2, 0],
      ['add', 0, 2],
      ['same', 3, 3]
    ]
  )
  assert.equal(compare('', '').rows.length, 0)
  assert.equal(compare('a', 'a\n').rows.length, 2)
  assert.equal(compare('x\n'.repeat(1200), 'y\n'.repeat(1200)).coarse, true)
  assert.throws(() => compare('', 'x\n'.repeat(20000)))
})
import { tasks } from '../../examples/project-tasks/tasks.mjs'
test('task list accepts conventional scripts and simple Make targets without interpreting commands', () => {
  const npm = tasks(
    'package.json',
    JSON.stringify({
      scripts: { build: 'echo hello', 'test:all': 'rm mock', 'x;ls': 'unexpected', '--flag': 'unexpected' }
    })
  )
  assert.deepEqual(
    npm.map((x) => x.command),
    ['npm run build', 'npm run test:all']
  )
  assert.deepEqual(
    tasks('Makefile', '.PHONY: all\nall test: a\n\t@echo bad: bar\nA := value\n%.o: %.cc\nall:\n').map(
      (x) => x.command
    ),
    ['make all', 'make test']
  )
  assert.throws(() => tasks('package.json', '{'))
  assert.throws(() => tasks('output.log', 'hello:'))
})
