import { app } from 'electron'
import { mkdirSync, renameSync, writeFileSync } from 'fs'
import { readPluginConfig } from './pluginConfig'
import { join, dirname } from 'path'
import type { PluginChoice, PluginFsScope } from '../shared/types'

// 代码级插件的权限决策存储（Tier 2）：userData/plugin-permissions.json。
// 形态 {version:1, grants:{'<插件id>':{declared:[...], declaredFs:[...], connect:[...],
// fs:[...], denied?:true, decidedAt:iso}}}：
// - declared/declaredFs 是决策时的 manifest 声明快照——插件事后改声明（connect
//   加 origin、fs 加 write 档），与当前声明集合不一致即视为未决策，渲染层
//   重新弹批准框（防"先申请无害权限、改 manifest 塞进高危权限后静默沿用旧
//   批准"）；
// - connect/fs 是实际授权列表（CSP 与 fs gate 分别取它们与当前声明的交集），
//   denied=true 表示用户拒绝（两者恒空）；
// - 只在变化时回写（沿用 profiles.json 的口径）。
// 旧授权没有来源快照，不能确定与当前插件相同，升级后需重新确认一次。

// origin 白名单条目：scheme://host[:port]，http 仅放行本机回环（https 任意）
const CONNECT_ORIGIN_RE = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/
const MAX_ORIGIN_LEN = 200
// 单插件声明的 origin 条数上限（manifest 侧同值，见 plugins.ts）
export const MAX_PLUGIN_CONNECT = 8

// fs 档位词汇与 PluginFsScope 同集，这里独立校验（清洗手工编辑的落盘文件）
function cleanFsScopes(raw: unknown): PluginFsScope[] {
  if (!Array.isArray(raw)) return []
  const out: PluginFsScope[] = []
  for (const s of raw) {
    if ((s === 'read' || s === 'write' || s === 'pick' || s === 'folder') && !out.includes(s)) out.push(s)
  }
  return out
}

export function validConnectOrigin(s: unknown): s is string {
  if (typeof s !== 'string' || !s || s.length > MAX_ORIGIN_LEN) return false
  if (!CONNECT_ORIGIN_RE.test(s)) return false
  if (s.startsWith('http://')) {
    const host = s.slice('http://'.length).split(':')[0]!
    return host === 'localhost' || host === '127.0.0.1'
  }
  return true
}

// 一次已落盘的决策
export interface PermDecision {
  omit?: string[]
  session?: boolean
  requestId: string
  /** 决策时的 connect 声明快照（校验后的 origin 列表） */
  declared: string[]
  /** 决策时的 fs 声明快照（read/write 档位） */
  declaredFs: PluginFsScope[]
  /** 实际授权的 origin 列表（拒绝时为空） */
  connect: string[]
  /** 实际授权的 fs 档位（拒绝时为空） */
  fs: PluginFsScope[]
  denied?: boolean
  decidedAt: string
}

interface GrantsFile {
  version: 1
  grants: Record<string, PermDecision>
}

// 存储内条目的清洗：文件可被手工编辑，坏条目丢弃（同 profiles.json 口径）
function cleanDecision(raw: unknown): PermDecision | null {
  if (typeof raw !== 'object' || raw === null) return null
  const r = raw as Record<string, unknown>
  if (!Array.isArray(r.declared) || !Array.isArray(r.connect)) return null
  const seen = new Set<string>()
  const declared: string[] = []
  for (const o of r.declared) {
    if (validConnectOrigin(o) && !seen.has(o)) {
      seen.add(o)
      declared.push(o)
    }
  }
  const connect: string[] = []
  for (const o of r.connect) {
    // 授权必须落在声明范围内（手工编辑塞进未声明的 origin 一律无效）
    if (validConnectOrigin(o) && declared.includes(o) && !connect.includes(o)) connect.push(o)
  }
  const declaredFs = cleanFsScopes(r.declaredFs)
  const fs = cleanFsScopes(r.fs).filter((s) => declaredFs.includes(s))
  const d: PermDecision = {
    omit: Array.isArray(r.omit) ? r.omit.filter((x) => typeof x === 'string') : [],
    requestId: typeof r.requestId === 'string' ? r.requestId : '',
    declared,
    declaredFs,
    connect,
    fs,
    decidedAt: typeof r.decidedAt === 'string' ? r.decidedAt : ''
  }
  if (r.denied === true) d.denied = true
  return d
}

export class PluginPermStore {
  private file = ''
  private raw = ''
  private grants = new Map<string, PermDecision>()

  unavailable = false

  load(root = app.getPath('userData')): void {
    this.file = join(root, 'plugin-permissions.json')
    this.grants.clear()
    this.raw = ''
    this.unavailable = false
    try {
      const raw = readPluginConfig(this.file)
      if (raw === undefined) return
      const parsed = JSON.parse(raw) as GrantsFile
      if (
        parsed?.version !== 1 ||
        !parsed.grants ||
        typeof parsed.grants !== 'object' ||
        Array.isArray(parsed.grants)
      )
        throw Error('invalid grants')
      for (const [id, d] of Object.entries(parsed.grants)) {
        const c = cleanDecision(d)
        if (c) this.grants.set(id, c)
      }
      this.raw = raw
    } catch {
      this.grants.clear()
      this.unavailable = true
      console.error('[plugin-perms] cannot read plugin-permissions.json')
    }
  }

  /** 快照包含来源、入口和两维声明。旧记录或任一字段不匹配都不授权。 */
  get(id: string, requestId: string | undefined): PermDecision | undefined {
    const d = this.grants.get(id)
    return requestId && d?.requestId === requestId ? d : undefined
  }

  /** 仅持久化非会话授权，记录被用户取消勾选的权限。 */
  decide(
    id: string,
    requestId: string,
    declared: string[],
    declaredFs: PluginFsScope[],
    allow: boolean,
    choice?: PluginChoice
  ): void {
    if (this.unavailable) throw Error('plugin-permissions.json unavailable')
    const omit = choice?.omit ?? []
    const decision: PermDecision = {
      omit,
      session: choice?.session,
      requestId,
      declared: [...declared],
      declaredFs: cleanFsScopes(declaredFs),
      connect: allow
        ? [...new Set(declared)].filter((x) => !omit.includes(x)).slice(0, MAX_PLUGIN_CONNECT)
        : [],
      fs: allow ? cleanFsScopes(declaredFs).filter((x) => !omit.includes(x)) : [],
      decidedAt: new Date().toISOString()
    }
    if (!allow) decision.denied = true
    const previous = this.grants.get(id)
    this.grants.set(id, decision)
    if (decision.session && (!previous || previous.session)) return
    try {
      this.save()
    } catch (e) {
      if (previous) this.grants.set(id, previous)
      else this.grants.delete(id)
      throw e
    }
  }

  /** 清除决策（管理 UI 的「重新询问」）：回到未决策态，下次扫描重新弹批准框 */
  clear(id: string): void {
    if (this.unavailable) throw Error('plugin-permissions.json unavailable')
    const previous = this.grants.get(id)
    if (!previous) return
    this.grants.delete(id)
    if (previous.session) return
    try {
      this.save()
    } catch (e) {
      this.grants.set(id, previous)
      throw e
    }
  }

  private serialize(): GrantsFile {
    return { version: 1, grants: Object.fromEntries([...this.grants].filter(([, v]) => !v.session)) }
  }

  private save(): void {
    const next = JSON.stringify(this.serialize(), null, 2)
    if (next === this.raw) return
    mkdirSync(dirname(this.file), { recursive: true })
    const temp = this.file + '.' + process.pid + '.tmp'
    writeFileSync(temp, next, { mode: 0o600 })
    renameSync(temp, this.file)
    this.raw = next
  }
}
