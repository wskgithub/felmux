import { load, store, validate, type Workspace } from '../workspaces/workspaceData'
import {
  maxTransfer,
  transferVersion,
  transferSettings,
  parseTransfer,
  pluginList
} from '../../../shared/validation/transfer'
import type { AppSettings, ThemeDef, PluginInfo } from '../app/api'
import { api } from '../app/api'

export interface Plan {
  patch: Partial<AppSettings>
  add: Workspace[]
  remove: Workspace[]
  missing: string[]
  skipped: number
  source: 'file' | 'previous' | 'upgrade' | 'import'
}
export function makeExport(
  settings: AppSettings,
  themes: ThemeDef[],
  plugins: PluginInfo[],
  agents: boolean,
  templates: boolean
) {
  const workspaces: Workspace[] = []
  let skipped = 0
  if (templates)
    for (const w of load()) {
      try {
        workspaces.push(validate(w, true))
      } catch {
        skipped++
      }
    }
  const raw = JSON.stringify(
    {
      format: transferVersion,
      settings: transferSettings(settings, themes, agents),
      plugins: pluginList(plugins),
      workspaces
    },
    null,
    2
  )
  if (workspaces.length > 100 || new TextEncoder().encode(raw).length > maxTransfer) throw Error('size')
  parseTransfer(raw)
  return { raw, skipped }
}
export function planTransfer(raw: string, plugins: PluginInfo[]): Plan {
  const { patch, workspaces, plugins: inventory } = parseTransfer(raw)
  const names = new Set(load().map((w) => w.name))
  const add: Workspace[] = []
  for (const entry of workspaces) {
    const w = validate(entry as Workspace, true)
    if (names.has(w.name)) continue
    add.push(w)
    names.add(w.name)
  }
  return {
    patch,
    add,
    remove: [],
    skipped: workspaces.length - add.length,
    source: 'file',
    missing: inventory.filter((item) => !plugins.some((p) => p.id === item.id)).map((p) => p.id)
  }
}

const receiptKey = 'felmux.preferences.import.v1'
export function undoTemplates(at: number): Workspace[] {
  const receipt = JSON.parse(localStorage.getItem(receiptKey) ?? 'null')
  if (receipt?.at !== at || !Array.isArray(receipt.add)) return []
  const current = load()
  return receipt.add
    .map((w: Workspace) => validate(w, true))
    .filter((w: Workspace) => current.some((v) => JSON.stringify(w) === JSON.stringify(v)))
}

export async function applyPlan(plan: Plan, save: (p: Partial<AppSettings>) => Promise<void>) {
  const before = localStorage.getItem(store)
  const templates = plan.add.length || plan.remove.length
  const items: Workspace[] = templates ? JSON.parse(before ?? '[]') : []
  if (!Array.isArray(items) || plan.add.some((a) => items.some((w) => w.name === a.name)))
    throw Error('changed')
  const next = items.filter((w) => !plan.remove.some((item) => JSON.stringify(item) === JSON.stringify(w)))
  if (plan.source === 'file') {
    const at = await api.checkpoint()
    localStorage.setItem(receiptKey, JSON.stringify({ at, add: plan.add }))
  }
  // 先确认浏览器存储空间足够。设置写盘失败则原样撤回本次模板修改。
  if (templates) {
    if (before !== localStorage.getItem(store)) throw Error('changed')
    localStorage.setItem(store, JSON.stringify([...next, ...plan.add]))
  }
  try {
    await save(plan.patch)
  } catch (error) {
    if (templates) {
      if (before === null) localStorage.removeItem(store)
      else localStorage.setItem(store, before)
    }
    throw error
  }
}
