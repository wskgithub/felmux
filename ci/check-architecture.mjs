import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import assert from 'node:assert/strict'
import { isBuiltin } from 'node:module'
import ts from 'typescript'

const sources = (root) =>
  readdirSync(root, { recursive: true })
    .filter((name) => /\.tsx?$/.test(name))
    .map((name) => join(root, name))
const config = ts.readConfigFile('tsconfig.test.json', ts.sys.readFile)
const { fileNames, errors } = ts.parseJsonConfigFileContent(config.config, ts.sys, '.')
assert.deepEqual(errors, [])
const files = sources('src')
for (const file of [...files, ...sources('tests'), ...sources('tools'), 'electron.vite.config.ts']) {
  assert.ok(fileNames.includes(file), 'Missing type coverage for ' + file)
}

// 在源文件上检查静态、类型与惰性导入，打包后的树摇优化会掩盖依赖关系。
const handlers = new Map()
const requests = new Map()
function checkChannel(file, node) {
  const call = node.expression
  if (!ts.isPropertyAccessExpression(call) || !ts.isIdentifier(call.expression)) return
  const main = call.expression.text === 'ipcMain'
  if (!main && call.expression.text !== 'ipcRenderer') return
  const mode = call.name.text
  if (!(main ? ['on', 'handle'] : ['send', 'invoke']).includes(mode)) return
  const channel = node.arguments[0]
  assert.ok(channel && ts.isStringLiteralLike(channel), 'Dynamic IPC channel in ' + file)
  const key = channel.text
  const kind = ['on', 'send'].includes(mode) ? 'send' : 'invoke'
  const map = main ? handlers : requests
  if (main) {
    assert.ok(file.startsWith('src/main/ipc/'), file)
    assert.ok(!map.has(key), 'Duplicate handler: ' + key)
  } else {
    assert.ok(file.startsWith('src/preload/'), file)
    if (map.has(key)) assert.equal(map.get(key), kind, key)
  }
  map.set(key, kind)
}
function imports(file) {
  const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
  const deps = new Set()
  function visit(node) {
    if (ts.isCallExpression(node)) checkChannel(file, node)
    let spec
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) spec = node.moduleSpecifier
    if (
      ts.isCallExpression(node) &&
      (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(node.expression) && node.expression.text === 'require'))
    )
      spec = node.arguments[0]
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) spec = node.argument.literal
    if (spec && ts.isStringLiteralLike(spec)) {
      const path = spec.text.split('?')[0]
      if (path.startsWith('.')) {
        const base = normalize(join(dirname(file), path))
        const target = [base, base + '.ts', base + '.tsx', base + '/index.ts', base + '/index.tsx'].find(
          (f) => files.includes(f)
        )
        const layer = file.split('/')[1]
        if (base.startsWith('tests/') || base.startsWith('tools/')) {
          assert.ok(
            (file === 'src/main/index.ts' && base === 'tests/e2e/testRunner') ||
              (file === 'src/renderer/src/app/App.tsx' && base === 'tests/e2e/renderer/driver'),
            file + ' → ' + base
          )
        }
        if (base.startsWith('src/')) {
          assert.ok(
            base.startsWith('src/' + layer + '/') || base.startsWith('src/shared/'),
            file + ' → ' + base
          )
        }
        if (target) deps.add(target)
      } else if (file.startsWith('src/renderer/') || file.startsWith('src/shared/')) {
        assert.ok(
          !isBuiltin(path) && !path.startsWith('node:') && path.split('/')[0] !== 'electron',
          file + ' → ' + path
        )
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return deps
}
const done = new Set()
const stack = []
function check(file) {
  if (done.has(file)) return
  assert.ok(!stack.includes(file), 'Cycle: ' + [...stack, file].join(' → '))
  stack.push(file)
  for (const dep of imports(file)) check(dep)
  stack.pop()
  done.add(file)
}
files.forEach(check)
assert.ok(handlers.size > 0)
assert.deepEqual(handlers, requests, 'Preload IPC requests must match main handlers')
console.log('ARCHITECTURE_OK', done.size, 'IPC', handlers.size)
