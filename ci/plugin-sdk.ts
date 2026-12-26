import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildSync } from 'esbuild'
import ts from 'typescript'

// Only ship types reachable from the public frame API. Keep Electron's preload
// interface and all host bindings out of author projects.
export function writeSdk(root: string) {
  const types = new Map<string, ts.InterfaceDeclaration | ts.TypeAliasDeclaration>()
  for (const name of ['types', 'i18n']) {
    const file = 'src/shared/' + name + '.ts'
    const module = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true)
    for (const node of module.statements)
      if (ts.isTypeAliasDeclaration(node) || ts.isInterfaceDeclaration(node)) types.set(node.name.text, node)
  }
  const needed = new Set(['TermManagerGlobal', 'TmScopedApi'])
  const lines: string[] = []
  const visit = (node: ts.Node) => {
    if (ts.isTypeReferenceNode(node) && types.has(node.typeName.getText()))
      needed.add(node.typeName.getText())
    ts.forEachChild(node, visit)
  }
  for (const key of needed) {
    const node = types.get(key)!
    visit(node)
    lines.push(node.getText())
  }
  lines.push('declare global { const termManager: TermManagerGlobal }', '')
  writeFileSync(join(root, 'term-manager.d.ts'), lines.join('\n\n'))
}

export function compile(root: string) {
  const entry = join(root, 'main.ts')
  const program = ts.createProgram([entry, join(root, 'term-manager.d.ts')], {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    noEmit: true,
    strict: true,
    types: []
  })
  const diagnostics = ts.getPreEmitDiagnostics(program)
  if (diagnostics.length)
    throw Error(
      ts.formatDiagnostics(diagnostics, {
        getCurrentDirectory: () => process.cwd(),
        getCanonicalFileName: (file) => file,
        getNewLine: () => '\n'
      })
    )
  return buildSync({
    entryPoints: [entry],
    format: 'esm',
    platform: 'browser',
    bundle: true,
    write: false,
    target: 'es2022'
  }).outputFiles[0].text
}
