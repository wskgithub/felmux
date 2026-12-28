import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, normalize } from 'node:path'
import assert from 'node:assert/strict'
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
function imports(file) {
  const ast = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
  const deps = new Set()
  function visit(node) {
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
              (file === 'src/renderer/src/App.tsx' && base === 'tests/e2e/renderer/driver'),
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
        assert.ok(!path.startsWith('node:') && path !== 'electron', file + ' → ' + path)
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
console.log('ARCHITECTURE_OK', done.size)
