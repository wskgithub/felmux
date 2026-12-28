import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { openSync, closeSync } from 'node:fs'
import type { AppSettings, RecoveryKind, RecoveryPoint } from '../../shared/contracts/settings'
import { DEFAULT_SETTINGS } from '../../shared/defaults/settings'
import { sanitize } from '../../shared/validation/preferences'

export function writeConfig(path: string, value: unknown) {
  const tmp = path + '.' + process.pid + '.tmp'
  const fd = openSync(tmp, 'wx', 0o600)
  try {
    try {
      writeFileSync(fd, JSON.stringify(value, null, 2))
    } finally {
      closeSync(fd)
    }
    renameSync(tmp, path)
  } catch (error) {
    try {
      unlinkSync(tmp)
    } catch {
      /* 未创建临时文件 */
    }
    throw error
  }
}

export function readConfig(raw: unknown): AppSettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('Invalid configuration')
  if ('version' in raw && raw.version !== 1) throw Error('Unsupported configuration')
  return sanitize(raw, DEFAULT_SETTINGS)
}

// 恢复点均为本机私有文件。升级基线与日常编辑分离，不在每次启动时滚动覆盖。
export class Recovery {
  constructor(private dir: string) {}
  private path(kind: RecoveryKind) {
    return join(this.dir, 'settings.' + kind + '.json')
  }
  read(kind: RecoveryKind): RecoveryPoint | undefined {
    try {
      const raw = JSON.parse(readFileSync(this.path(kind), 'utf8'))
      if (
        raw?.format !== 1 ||
        typeof raw.release !== 'string' ||
        !Number.isSafeInteger(raw.at) ||
        !raw.settings ||
        !Object.keys(DEFAULT_SETTINGS).every((key) => Object.hasOwn(raw.settings, key))
      )
        return
      return { kind, at: raw.at, release: raw.release, settings: readConfig(raw.settings) }
    } catch {
      return
    }
  }
  save(kind: RecoveryKind, settings: AppSettings, release: string) {
    mkdirSync(this.dir, { recursive: true })
    const at = Date.now()
    writeConfig(this.path(kind), { format: 1, at, release, settings })
    return at
  }
  list() {
    return (['import', 'upgrade', 'previous'] as const).flatMap((kind) => this.read(kind) ?? [])
  }
  mirror(settings: AppSettings) {
    writeConfig(join(this.dir, 'settings.last-good.json'), { version: 1, ...settings })
  }
  latest() {
    try {
      const raw = JSON.parse(readFileSync(join(this.dir, 'settings.last-good.json'), 'utf8'))
      if (Object.keys(DEFAULT_SETTINGS).every((key) => Object.hasOwn(raw, key))) return readConfig(raw)
    } catch {
      /* 缺失或损坏时取最新可读恢复点 */
    }
    return this.list().sort((a, b) => b.at - a.at)[0]?.settings
  }
  prepare(settings: AppSettings, release: string) {
    if (this.read('upgrade')?.release !== release) this.save('upgrade', settings, release)
  }
}

export class SafeStart {
  constructor(private dir: string) {}
  private get path() {
    return join(this.dir, 'safe-start.once')
  }
  get queued() {
    return existsSync(this.path)
  }
  set(next: boolean) {
    if (next) {
      mkdirSync(this.dir, { recursive: true })
      writeConfig(this.path, true)
    } else if (this.queued) unlinkSync(this.path)
    return this.queued
  }
}
