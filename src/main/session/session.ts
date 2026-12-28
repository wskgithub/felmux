import { tr } from '../../shared/i18n'
import { app } from 'electron'
import { randomUUID } from 'crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { PersistedSession, SessionTab, TabGroup } from '../../shared/types'

export type { PersistedSession, SessionTab, TabGroup } from '../../shared/types'

const SESSION_VERSION = 1
const TITLE_MAX = 200

function validId(s: unknown): s is string {
  return typeof s === 'string' && s.length > 0 && s.length <= 100
}

function label(s: unknown, max: number, fallback: string): string {
  if (typeof s !== 'string' || !s) return fallback
  return s.slice(0, max).replace(/[\uD800-\uDBFF]$/, '')
}

// 读写走同一套规则。服务器身份必须完整，展示字段和单个坏条目不能阻止
// 已有任务重新附着。未登记的窗口仍会由后端按实际 tmux 清单收回。
function normalizeSession(raw: unknown): PersistedSession | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<PersistedSession>
  if (r.version !== SESSION_VERSION ||
      !validId(r.socketName) || !/^termmgr-\d+$/.test(r.socketName) ||
      !validId(r.sessionName) || !/^tmgr-\d+$/.test(r.sessionName) ||
      typeof r.ownerPid !== 'number' || !Number.isSafeInteger(r.ownerPid) || r.ownerPid <= 0) {
    return null
  }

  const groups = new Map<string, TabGroup>()
  for (const g of Array.isArray(r.groups) ? r.groups : []) {
    if (!validId(g?.id) || !validId(g.color)) continue
    groups.set(g.id, {
      id: g.id, name: label(g.name, 100, tr('组')), color: g.color, collapsed: g.collapsed === true
    })
  }
  const ids = new Set<string>()
  const windows = new Set<string>()
  function collect(list: unknown): SessionTab[] {
    const out: SessionTab[] = []
    for (const t of Array.isArray(list) ? list : []) {
      if (!validId(t?.id) || ids.has(t.id) || !validId(t.windowId) ||
          !/^@\d+$/.test(t.windowId) || windows.has(t.windowId)) continue
      ids.add(t.id)
      windows.add(t.windowId)
      out.push({
        id: t.id,
        windowId: t.windowId,
        profileId: typeof t.profileId === 'string' && t.profileId && t.profileId.length <= 256
          ? t.profileId : 'restored',
        title: label(t.title, TITLE_MAX, tr('会话')),
        color: validId(t.color) ? t.color : undefined,
        pinned: t.pinned === true,
        groupId: !t.pinned && groups.has(t.groupId) ? t.groupId : undefined,
        renamed: t.renamed === true
      })
    }
    return out
  }

  const background = collect(r.background)
  const tabs = collect(r.tabs)
  return {
    version: SESSION_VERSION,
    socketName: r.socketName,
    sessionName: r.sessionName,
    ownerPid: r.ownerPid,
    savedAt: typeof r.savedAt === 'string' ? r.savedAt : '',
    groups: [...groups.values()],
    tabs,
    background,
    activeId: tabs.find((t) => t.id === r.activeId)?.id ?? tabs[0]?.id ?? '',
    promptRestore: background.length > 0 && r.promptRestore === true
  }
}

/** clear() 落盘的空态墓碑（{version, tabs:[]}）：合法的「无保留会话」而非坏
 *  文件——load 静默接受，否则每次启动都刷一条 bad sessions.json 错误日志 */
function isClearedTombstone(raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null) return false
  const r = raw as Record<string, unknown>
  return (
    r.version === SESSION_VERSION &&
    Array.isArray(r.tabs) &&
    r.tabs.length === 0 &&
    r.socketName === undefined &&
    r.sessionName === undefined
  )
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (e) {
    // ESRCH = 进程确实死了；EPERM 等其它错误保守当作活着
    return (e as NodeJS.ErrnoException).code !== 'ESRCH'
  }
}

/**
 * 会话持久化（userData/sessions.json）：退出保留会话时记录 tmux 服务器身份
 * 与标签元数据（含固定/分组/改名态），下次启动据此附着恢复。主进程是唯一写者：
 * 渲染层 session:sync 上报 UI 态、后端 create/kill 改变窗口集合时都会经 save() 落盘。
 */
export class SessionStore {
  private file = ''
  private session: PersistedSession | null = null

  load(): void {
    this.file = join(app.getPath('userData'), 'sessions.json')
    if (!existsSync(this.file)) return
    try {
      const raw = JSON.parse(readFileSync(this.file, 'utf-8')) as unknown
      if (isClearedTombstone(raw)) return
      this.session = normalizeSession(raw)
      if (!this.session) throw new Error('invalid session identity')
    } catch (e) {
      console.error('[session] bad sessions.json, ignoring:', e)
      this.session = null
    }
  }

  get(): PersistedSession | null {
    return this.session
  }

  /**
   * 附着候选判定：有持久化记录、记录的属主进程已死（活进程 = 另一实例在管，
   * 单实例锁之外的双保险）、socket 名形如本应用私有命名（防外部文件名注入命令行）。
   */
  attachCandidate(): PersistedSession | null {
    const s = this.session
    if (!s) return null
    if (pidAlive(s.ownerPid)) return null
    return s
  }

  /** 渲染层 UI 态上报后与后端窗口映射 join 落盘；tabs 为空时清空记录。 */
  update(patch: Omit<PersistedSession, 'version' | 'ownerPid' | 'savedAt'>): boolean {
    const next = normalizeSession({
      ...patch,
      version: SESSION_VERSION,
      ownerPid: process.pid,
      savedAt: new Date().toISOString()
    })
    return !!next && this.save(next)
  }

  clear(): boolean {
    return this.save(null)
  }

  private save(next: PersistedSession | null): boolean {
    const tmp = `${this.file}.${randomUUID()}.tmp`
    try {
      mkdirSync(app.getPath('userData'), { recursive: true })
      const data = next ?? { version: SESSION_VERSION, tabs: [] }
      writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx', flush: true })
      renameSync(tmp, this.file)
      this.session = next
      return true
    } catch (e) {
      try { unlinkSync(tmp) } catch { /* 临时文件可能尚未创建 */ }
      console.error('[session] failed to write sessions.json:', e)
      return false
    }
  }
}
