import { DEFAULT_SETTINGS, type AppSettings } from '../../shared/types'
import { sanitize } from '../../shared/validation/preferences'
import { Recovery, readConfig, writeConfig } from './recovery'
import { app } from 'electron'
import { execFile } from 'child_process'
import { existsSync, mkdirSync, readFileSync, copyFileSync } from 'fs'
import { join } from 'path'
export type { AppSettings, ThemeOption } from '../../shared/types'
export { DEFAULT_SETTINGS }

const CONFIG_VERSION = 1

interface ConfigFile extends AppSettings {
  release: string
  version: number
}

// fc-list 不可用时的兜底候选（本机探测失效也不至于无字体可选）
const FALLBACK_FONTS = [
  'JetBrainsMono Nerd Font',
  'FiraCode Nerd Font',
  'JetBrains Mono',
  'DejaVu Sans Mono',
  'Noto Mono',
  'Ubuntu Mono',
  'Liberation Mono'
]

export class SettingsStore {
  private settings: AppSettings = { ...DEFAULT_SETTINGS }
  private file = ''
  private directory = ''
  private release = ''
  private recovery!: Recovery
  gpuOff = false
  damaged = false
  backupFailed = false
  load(directory = app.getPath('userData'), release = __APP_VERSION__): void {
    this.directory = directory
    this.release = release
    this.file = join(directory, 'settings.json')
    this.recovery = new Recovery(directory)
    this.settings = { ...DEFAULT_SETTINGS }
    this.damaged = false
    this.backupFailed = false
    if (!existsSync(this.file)) return
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8'))
      this.settings = readConfig(data)
      if (data.release === release) return
    } catch {
      // 损坏的源文件不覆盖任何恢复点。只有用户再次保存时才替换原文件。
      this.damaged = true
      this.settings = this.recovery.latest() ?? this.settings
      return
    }
    try {
      this.recovery.prepare(this.settings, release)
    } catch {
      this.backupFailed = true
    }
  }
  recoveryState() {
    return { damaged: this.damaged, backupFailed: this.backupFailed, points: this.recovery.list() }
  }
  checkpoint() {
    return this.recovery.save('import', this.settings, this.release)
  }
  get(): AppSettings {
    return { ...this.settings }
  }

  set(patch: unknown): AppSettings {
    const next = sanitize(patch, this.settings)
    this.save(next)
    this.settings = next
    return this.get()
  }

  private save(next = this.settings): void {
    mkdirSync(this.directory, { recursive: true })
    const cfg: ConfigFile = { version: CONFIG_VERSION, release: this.release, ...next }
    if (this.damaged) copyFileSync(this.file, this.file + '.invalid-' + Date.now())
    if (!this.damaged) this.recovery.save('previous', this.settings, this.release)
    writeConfig(this.file, cfg)
    this.damaged = false
    // 主文件已提交。镜像写入失败时保留上一个有效镜像并单独提示，不向调用者报告主写入失败。
    try {
      this.recovery.mirror(next)
    } catch {
      this.backupFailed = true
    }
  }
}

let fontsCache: string[] | null = null

/**
 * 枚举本机等宽字体族（供设置页字体下拉）：
 * :mono 限定等宽，charset=0041（含大写 A）剔除 Noto Color Emoji / PowerlineSymbols 等
 * 只有符号的假阳性。结果进程内缓存；fc-list 缺失或失败时回落内置列表。
 */
export function listMonospaceFonts(): Promise<string[]> {
  if (fontsCache) return Promise.resolve(fontsCache)
  return new Promise((resolve) => {
    execFile(
      'fc-list',
      [':mono:charset=0041', '-f', '%{family[0]}\\n'],
      { timeout: 3000, maxBuffer: 1 << 20 },
      (err, stdout) => {
        if (err) console.error('[settings] fc-list failed, using fallback font list:', err.message)
        const families = err
          ? []
          : [
              ...new Set(
                stdout
                  .split('\n')
                  .map((s) => s.trim())
                  .filter(Boolean)
              )
            ].sort((a, b) => a.localeCompare(b))
        fontsCache = families.length ? families : [...FALLBACK_FONTS]
        resolve(fontsCache)
      }
    )
  })
}
