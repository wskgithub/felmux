import { parse } from 'acorn'
import { openEnvelope } from './pluginSignature'
import { posix } from 'node:path'
import { validConnectOrigin, MAX_PLUGIN_CONNECT } from './pluginOrigins'
import { createHash, randomUUID } from 'node:crypto'
import {
  existsSync,
  readdirSync,
  renameSync,
  mkdirSync,
  lstatSync,
  readFileSync,
  writeFileSync,
  unlinkSync
} from 'node:fs'
import { join } from 'node:path'
import type { PackagePreview, PluginIssue, PluginSummary } from '../../shared/types'

export interface PluginBundle extends PackagePreview {
  version: string
  files: Record<string, string>
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
function field(v: unknown, max: number) {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(v))
    throw Error('field')
  return v.trim()
}
function scopes<T extends string>(v: unknown, allowed: readonly T[]): T[] {
  if (v === undefined) return []
  if (!Array.isArray(v) || new Set(v).size !== v.length || !v.every((x) => allowed.includes(x)))
    throw Error('scope')
  return v
}
export function validResource(path: string) {
  return (
    path.length <= 128 && /^(?:[A-Za-z0-9][\w.-]*\/)*[A-Za-z0-9][\w.-]*\.(?:js|mjs|css|json|svg)$/.test(path)
  )
}

// Resolve only within the immutable package. No plugin code runs during validation.
function checkModules(files: Record<string, string>) {
  for (const [name, text] of Object.entries(files)) {
    if (!/\.m?js$/.test(name)) continue
    const nodes: unknown[] = [parse(text, { ecmaVersion: 'latest', sourceType: 'module' })]
    while (nodes.length) {
      const value = nodes.pop()
      if (!isRecord(value)) continue
      if (
        value.source &&
        ['ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression'].includes(
          String(value.type)
        )
      ) {
        const spec = isRecord(value.source) && value.source.type === 'Literal' ? value.source.value : null
        if (typeof spec !== 'string' || !/^\.{1,2}\//.test(spec))
          throw Error('import: ' + name + ' requires a relative string literal')
        const target = posix.join(posix.dirname(name), spec)
        if (!/\.m?js$/.test(target) || !Object.hasOwn(files, target))
          throw Error('import: ' + name + ' → ' + spec)
      }
      for (const item of Object.values(value)) {
        if (Array.isArray(item)) {
          for (const node of item) nodes.push(node)
        } else if (item && typeof item === 'object') nodes.push(item)
      }
    }
  }
}

export function parsePackage(raw: string, checkedModules?: ReadonlySet<string>): PluginBundle {
  if (Buffer.byteLength(raw) > 2_097_152) throw Error('size')
  const { bundle, signer } = openEnvelope(raw)
  if (!isRecord(bundle) || bundle.format !== 1 || !isRecord(bundle.files)) throw Error('format')
  const files: Record<string, string> = Object.create(null)
  if (Object.keys(bundle.files).length > 64) throw Error('limit')
  for (const [path, data] of Object.entries(bundle.files)) {
    if (typeof data !== 'string' || !validResource(path) || Buffer.byteLength(data) > 1_000_000)
      throw Error('resource')
    files[path] = data
  }
  if (!files['manifest.json'] || Buffer.byteLength(files['manifest.json']) > 65536) throw Error('manifest')
  const m = JSON.parse(files['manifest.json'])
  if (!isRecord(m) || m.apiVersion !== 2) throw Error('apiVersion')
  const keys = [
    'id',
    'name',
    'description',
    'author',
    'version',
    'apiVersion',
    'entry',
    'panel',
    'permissions',
    'activation',
    'suspendAfter',
    'locale'
  ]
  if (Object.keys(m).some((key) => !keys.includes(key))) throw Error('manifest')
  const id = field(m.id, 64),
    version = field(m.version, 32),
    entry = field(m.entry, 128)
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw Error('id')
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version)) throw Error('version')
  if (!files[entry] || !/\.(js|mjs)$/.test(entry)) throw Error('entry')
  const p: PluginBundle = {
    apiVersion: 2,
    id,
    version,
    entry,
    name: field(m.name, 80),
    files,
    signer,
    digest: createHash('sha256').update(raw).digest('hex')
  }
  if (m.author !== undefined) p.author = field(m.author, 80)
  if (m.description !== undefined) p.description = field(m.description, 360)
  if (m.locale !== undefined) {
    if (!isRecord(m.locale)) throw Error('locale')
    p.locale = {}
    for (const key of ['name', 'description', 'title'] as const)
      if (m.locale[key] !== undefined)
        p.locale[key] = field(m.locale[key], key === 'description' ? 360 : key === 'name' ? 80 : 40)
  }
  if (m.panel !== undefined) {
    if (!isRecord(m.panel)) throw Error('panel')
    p.panel = { title: field(m.panel.title, 40) }
    if (m.panel.icon !== undefined) {
      const icon = field(m.panel.icon, 128)
      if (!files[icon] || !icon.endsWith('.svg') || Buffer.byteLength(files[icon]) > 262144)
        throw Error('icon')
      p.panel.icon = icon
    }
  }
  const activation = m.activation ?? (p.panel ? 'panel' : 'startup')
  if (activation !== 'startup' && (activation !== 'panel' || !p.panel)) throw Error('activation')
  p.activation = activation
  if (m.suspendAfter !== undefined) {
    const s = m.suspendAfter
    if (activation !== 'panel' || typeof s !== 'number' || !Number.isInteger(s) || s < 1 || s > 86400)
      throw Error('suspendAfter')
    p.suspendAfter = s
  }
  if (m.permissions !== undefined) {
    const r = m.permissions
    if (!isRecord(r) || Object.keys(r).some((k) => !['connect', 'fs', 'terminal'].includes(k)))
      throw Error('permissions')
    const terminal = scopes(r.terminal, [
      'tabs',
      'input',
      'output',
      'create',
      'selection',
      'tasks',
      'git',
      'system'
    ] as const)
    const fs = scopes(r.fs, ['read', 'write', 'pick', 'folder'] as const)
    const connect = r.connect === undefined ? [] : r.connect
    if (
      !Array.isArray(connect) ||
      connect.length > MAX_PLUGIN_CONNECT ||
      !connect.every(validConnectOrigin) ||
      new Set(connect).size !== connect.length
    )
      throw Error('connect')
    p.permissions = { terminal, fs, connect }
  }
  if (!checkedModules?.has(p.digest)) checkModules(files)
  return p
}

export function summary(p: PluginSummary): PluginSummary {
  const {
    id,
    name,
    signer,
    version,
    apiVersion,
    entry,
    author,
    description,
    locale,
    panel,
    permissions,
    activation
  } = p
  return {
    id,
    name,
    signer,
    version,
    apiVersion,
    entry,
    author,
    description,
    locale,
    panel,
    permissions,
    activation,
    suspendAfter: p.suspendAfter
  }
}

// A managed package is one file. No extraction, no plugin-controlled filesystem paths.
export class PluginPackages {
  private pending?: { preview: PackagePreview; raw: string; replaced?: string }
  readonly issues: PluginIssue[] = []
  private cache = new Map<string, { stamp: string; bundle: PluginBundle }>()
  constructor(
    private readonly root: string,
    private readonly reserved: (id: string) => boolean = () => false
  ) {}
  private path(id: string) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(id)) throw Error('id')
    return join(this.root, id + '.tmplugin')
  }
  // Local data belongs to the plugin ID even after uninstall. Keep the first
  // approved key with it and reject a change before preview or activation.
  publisher(id: string): string | undefined {
    const file = this.path(id) + '.signer'
    const stat = lstatSync(file, { throwIfNoEntry: false })
    if (!stat) return
    if (!stat.isFile() || stat.size !== 64) throw Error('publisher')
    const value = readFileSync(file, 'utf8')
    if (!/^[0-9a-f]{64}$/.test(value)) throw Error('publisher')
    return value
  }
  private current(id: string): PluginBundle | undefined {
    const path = this.path(id)
    if (!existsSync(path)) return
    const st = lstatSync(path)
    if (!st.isFile() || st.size > 2_097_152) throw Error('size')
    const stamp = [st.ino, st.size, st.ctimeMs, st.mtimeMs].join(':')
    const hit = this.cache.get(id)
    const signer = this.publisher(id)
    // Same-length rewrites can share timestamps. Only reuse a signed module
    // after matching its bytes, including on filesystems with coarse clocks.
    if (hit?.stamp === stamp && !signer && !hit.bundle.signer) return hit.bundle
    const bytes = readFileSync(path)
    if (
      hit?.bundle.signer &&
      hit.bundle.signer === signer &&
      createHash('sha256').update(bytes).digest('hex') === hit.bundle.digest
    )
      return hit.bundle
    const bundle = parsePackage(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes))
    if (bundle.id !== id) throw Error('id')
    if (signer !== bundle.signer) throw Error('publisher')
    this.cache.set(id, { stamp, bundle })
    return bundle
  }
  list() {
    this.issues.length = 0
    const out: PluginBundle[] = []
    let names: string[]
    try {
      names = existsSync(this.root)
        ? readdirSync(this.root)
            .filter((n) => n.endsWith('.tmplugin'))
            .sort()
        : []
    } catch {
      this.issues.push({ source: 'plugin-packages', reason: 'invalid' })
      this.cache.clear()
      return []
    }
    const live = new Set<string>()
    for (const source of names.slice(0, 64)) {
      try {
        const p = this.current(source.slice(0, -9))
        if (p) {
          out.push(p)
          live.add(p.id)
        }
      } catch (error) {
        const reason =
          error instanceof Error && (error.message === 'publisher' || error.message === 'signature')
            ? error.message
            : 'invalid'
        this.issues.push({ source, reason })
      }
    }
    if (names.length > 64) this.issues.push({ source: '*.tmplugin', reason: 'limit' })
    for (const id of this.cache.keys()) if (!live.has(id)) this.cache.delete(id)
    return out
  }
  canRollback(id: string) {
    return existsSync(this.path(id) + '.previous')
  }
  reviewPrevious(id: string, expected: string) {
    this.pending = undefined
    if (this.current(id)?.digest !== expected) throw Error('stale')
    const file = this.path(id) + '.previous'
    const st = lstatSync(file)
    if (!st.isFile() || st.size > 2097152) throw Error('size')
    const raw = readFileSync(file, 'utf8')
    if (parsePackage(raw).id !== id) throw Error('conflict')
    return this.preview(raw)
  }
  preview(raw: string): PackagePreview {
    this.pending = undefined
    const pkg = parsePackage(raw)
    if (this.reserved(pkg.id)) throw Error('conflict')
    const prev = this.current(pkg.id)
    const signer = this.publisher(pkg.id)
    if ((prev || signer) && signer !== pkg.signer) throw Error('publisher')
    if (prev?.digest === pkg.digest) throw Error('identical')
    const preview = {
      ...summary(pkg),
      digest: pkg.digest,
      previous: prev?.version,
      previousPermissions: prev?.permissions,
      previousAuthor: prev?.author
    }
    this.pending = { preview, raw, replaced: prev?.digest }
    return preview
  }
  install(digest: string) {
    const request = this.pending
    if (!request || request.preview.digest !== digest) throw Error('stale')
    this.pending = undefined
    const id = request.preview.id
    if (this.reserved(id) || this.current(id)?.digest !== request.replaced) throw Error('stale')
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
    if (!request.replaced && readdirSync(this.root).filter((n) => n.endsWith('.tmplugin')).length >= 64)
      throw Error('limit')
    const target = this.path(id)
    const old = request.replaced ? readFileSync(target, 'utf8') : undefined
    if (old !== undefined && createHash('sha256').update(old).digest('hex') !== request.replaced)
      throw Error('stale')
    const pin = this.publisher(id)
    const signer = request.preview.signer
    if (pin && pin !== signer) throw Error('publisher')
    const first = signer && !pin
    if (first) writeFileSync(target + '.signer', signer, { flag: 'wx', mode: 0o600 })
    try {
      this.commit(id, request.raw, old)
    } catch (error) {
      if (first) unlinkSync(target + '.signer')
      throw error
    }
  }

  // Prepare both files before changing either installed version. Keep the
  // original rollback file until the final rename or unlink has succeeded.
  private commit(id: string, next?: string, old?: string) {
    const target = this.path(id)
    const backup = target + '.previous'
    const stage = join(this.root, '.' + randomUUID())
    const copy = stage + '.previous'
    const saved = stage + '.saved'
    let moved = false
    let rotated = false
    try {
      if (next !== undefined) writeFileSync(stage, next, { flag: 'wx', mode: 0o600 })
      if (old !== undefined) writeFileSync(copy, old, { flag: 'wx', mode: 0o600 })
      if (existsSync(backup)) {
        if (!lstatSync(backup).isFile()) throw Error('invalid backup')
        renameSync(backup, saved)
        moved = true
      }
      if (old !== undefined) {
        renameSync(copy, backup)
        rotated = true
      }
      if (next !== undefined) renameSync(stage, target)
      else unlinkSync(target)
    } catch (e) {
      if (moved) renameSync(saved, backup)
      else if (rotated) unlinkSync(backup)
      throw e
    } finally {
      for (const file of [stage, copy]) if (existsSync(file)) unlinkSync(file)
    }
    this.cache.delete(id)
    if (moved) {
      try {
        unlinkSync(saved)
      } catch {
        // The package has already changed. Refresh the registry even if cleanup failed.
        console.warn('[plugins] could not clean up saved rollback file', saved)
      }
    }
  }

  remove(id: string, digest: string) {
    const pkg = this.current(id)
    if (!pkg || pkg.digest !== digest) throw Error('stale')
    this.commit(id)
  }
}
// Only text resources supported by the sandbox go into portable packages.
export function directorySnapshot(root: string) {
  const entriesByPath: Array<[string, number, number, number, number]> = []
  let remaining = 2_097_152,
    entries = 0
  const visit = (dir: string, prefix: string, depth: number) => {
    if (depth > 8) throw Error('depth')
    for (const d of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (d.name.startsWith('.') || d.name === 'node_modules') continue
      if (++entries > 256 || d.isSymbolicLink()) throw Error('resource')
      const path = join(dir, d.name),
        key = prefix + d.name
      if (d.isDirectory()) {
        visit(path, key + '/', depth + 1)
        continue
      }
      if (!validResource(key)) continue
      const st = lstatSync(path)
      if (!d.isFile() || !st.isFile() || (remaining -= st.size) < 0) throw Error('size')
      entriesByPath.push([key, st.ino, st.size, st.mtimeMs, st.ctimeMs])
    }
  }
  visit(root, '', 0)
  return {
    stamp: JSON.stringify(entriesByPath),
    read() {
      const files: Record<string, string> = Object.create(null)
      for (const [key] of entriesByPath) files[key] = readFileSync(join(root, key), 'utf8')
      return JSON.stringify({ format: 1, files })
    }
  }
}
export function bundleDirectory(root: string) {
  return directorySnapshot(root).read()
}
