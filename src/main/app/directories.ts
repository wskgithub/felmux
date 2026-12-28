import { tr } from '../../shared/i18n'
import { app } from 'electron'
import { constants, statSync } from 'fs'
import { access, realpath, stat } from 'fs/promises'
import { isAbsolute, resolve } from 'path'

/** 校验外部传入的目录：必须是已存在的本地目录，否则无效（回退 profile.cwd/homedir） */
export function existingDir(p: unknown): string | undefined {
  if (typeof p !== 'string' || !p || /[\r\n]/.test(p)) return undefined
  const abs = resolve(p)
  try {
    return statSync(abs).isDirectory() ? abs : undefined
  } catch {
    return undefined
  }
}

// 省略目录才使用默认值。明确指定目录时先检查可进入性，避免 tmux 自行回退到 HOME。
export async function requiredDir(path: unknown): Promise<string> {
  if (typeof path !== 'string' || !isAbsolute(path) || /[\r\n\0]/.test(path))
    throw Error(tr('请提供有效的绝对路径'))
  const dir = await realpath(path)
  if (!(await stat(dir)).isDirectory()) throw Error(tr('不是目录'))
  await access(dir, constants.X_OK)
  return dir
}

/** 外部目录参数：--open-dir=<path> / --open-dir <path>（Nautilus 扩展用两段式，
    参数列表零拼接），否则第一个非选项位置参数（dev 下 argv[1] 是脚本路径） */
export function extractOpenDir(argv: string[]): string | undefined {
  const flag = argv.find((a) => a.startsWith('--open-dir='))
  if (flag) {
    const p = flag.slice('--open-dir='.length)
    if (p) return p
  }
  const i = argv.indexOf('--open-dir')
  if (i >= 0 && i + 1 < argv.length && argv[i + 1] && !argv[i + 1].startsWith('-')) {
    return argv[i + 1]
  }
  for (const a of argv.slice(app.isPackaged ? 1 : 2)) {
    if (!a.startsWith('-')) return a
  }
  return undefined
}

/** --agent=<id> / --agent <id>：与 --open-dir 配对（Nautilus 子菜单 / CLI 指名
    在目录启动 agent）。id 字符集与 settings 的 AGENT_ID_RE 同口径，非法值按
    未提供处理 */
export function extractAgentArg(argv: string[]): string | undefined {
  const eq = argv.find((a) => a.startsWith('--agent='))
  let v = eq ? eq.slice('--agent='.length) : undefined
  if (!v) {
    const i = argv.indexOf('--agent')
    if (i >= 0 && i + 1 < argv.length) v = argv[i + 1]
  }
  return v && /^[a-z0-9][a-z0-9-]*$/.test(v) ? v : undefined
}
