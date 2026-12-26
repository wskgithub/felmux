import { app } from 'electron'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'fs'
import { join, dirname } from 'path'

// 插件管理 UI 的禁用态存储：userData/plugin-state.json。
// 形态 {version:1, disabled:['<插件id>', ...]}：
// - 禁用是纯管理语义，与插件文件无关（文件夹还在，随时可再启用）；
// - 禁用的效果在主进程 list() 收口：声明式贡献（profiles/commands/themes）
//   清空下发，渲染层据此不挂代码帧（等价卸载）；
// - 只在变化时回写（沿用 plugin-permissions.json 的口径）。

interface StateFile {
  version: 1
  disabled: string[]
}

export class PluginStateStore {
  private file = ''
  private disabled = new Set<string>()

  load(root = app.getPath('userData')): void {
    this.file = join(root, 'plugin-state.json')
    const raw = existsSync(this.file) ? readFileSync(this.file, 'utf-8') : ''
    this.disabled.clear()
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as StateFile
        // 文件可被手工编辑：非字符串条目与重复项一律丢弃
        if (parsed && typeof parsed === 'object' && Array.isArray(parsed.disabled)) {
          for (const id of parsed.disabled) {
            if (typeof id === 'string' && id) this.disabled.add(id)
          }
        }
      } catch (e) {
        console.error('[plugin-state] bad plugin-state.json, starting empty:', e)
      }
    }
  }

  isDisabled(id: string): boolean {
    return this.disabled.has(id)
  }

  setDisabled(id: string, on: boolean): void {
    const had = this.disabled.has(id)
    if (on === had) return
    // 落盘成功后再更新内存。存储失败时 UI 可重试同一操作。
    const disabled = new Set(this.disabled)
    if (on) disabled.add(id)
    else disabled.delete(id)
    const out: StateFile = { version: 1, disabled: [...disabled].sort() }
    const next = JSON.stringify(out, null, 2)
    mkdirSync(dirname(this.file), { recursive: true })
    const temp = this.file + '.' + process.pid + '.tmp'
    writeFileSync(temp, next, { mode: 0o600 })
    renameSync(temp, this.file)
    this.disabled = disabled
  }
}
