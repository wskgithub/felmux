import { BUILTIN_THEMES, sanitizeTheme, type ThemeDef } from '../themes'
import { isLanguagePreference } from '../i18n'
import { connections } from '../ssh'
import { sanitizeKeys } from '../shortcuts'
import { SCROLLBACK_MAX, SCROLLBACK_MIN, type AppSettings, type CustomAgent } from '../types'

import { FONT_SIZE_MIN, FONT_SIZE_MAX } from '../validation/settings'
import { AGENT_NAME_MAX, CUSTOM_AGENTS_MAX, validAgentArgs } from '../validation/agents'

const FONT_FAMILY_MAX = 200
const DEFAULT_PROFILE_MAX = 100
// 配色方案 id：字符集不含空格与控制字符（/ 为插件命名空间 id 预留）；
// 不校验存在性——方案列表归 ThemeRegistry 管，渲染层解析不到时回退内建
const SCHEME_ID_MAX = 80
const SCHEME_ID_RE = /^[A-Za-z0-9/_-]+$/
// agent id（内置注册表/自定义/hiddenAgents 键）：小写字母数字与连字符
const AGENT_ID_RE = /^[a-z0-9][a-z0-9-]*$/
export function sanitize(input: unknown, base: AppSettings): AppSettings {
  if (typeof input !== 'object' || input === null) return { ...base }
  const raw = input as Record<string, unknown>
  const out: AppSettings = { ...base }

  if (isLanguagePreference(raw.language)) out.language = raw.language
  if (typeof raw.fontFamily === 'string') {
    out.fontFamily = raw.fontFamily
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .slice(0, FONT_FAMILY_MAX)
  }
  if (typeof raw.defaultProfileId === 'string') {
    out.defaultProfileId = raw.defaultProfileId
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .slice(0, DEFAULT_PROFILE_MAX)
  }
  if (Array.isArray(raw.importedThemes)) {
    const themes: ThemeDef[] = []
    for (const item of raw.importedThemes.slice(0, 2)) {
      if (
        !item ||
        typeof item.id !== 'string' ||
        !/^[A-Za-z0-9_-]{1,64}$/.test(item.id) ||
        [...BUILTIN_THEMES, ...themes].some((t) => t.id === item.id)
      )
        continue
      const theme = sanitizeTheme(item, 'import')
      if (theme) themes.push({ id: item.id, builtin: false, ...theme })
    }
    out.importedThemes = themes
  }
  if (raw.theme === 'dark' || raw.theme === 'light' || raw.theme === 'system') {
    out.theme = raw.theme
  }
  for (const key of ['darkTheme', 'lightTheme'] as const) {
    if (typeof raw[key] === 'string') {
      const id = (raw[key] as string)
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, SCHEME_ID_MAX)
      if (SCHEME_ID_RE.test(id)) out[key] = id
    }
  }
  if (typeof raw.keepSessionOnExit === 'boolean') {
    out.keepSessionOnExit = raw.keepSessionOnExit
  }
  for (const key of [
    'confirmMultiline',
    'shiftEnterCsi',
    'taskNotifications',
    'shellIntegration',
    'preferActive',
    'tabPreview',
    'autoWorkspace',
    'graphemes',
    'commandHistory',
    'statusBar',
    'statusDirectory',
    'statusGit',
    'statusTask'
  ] as const) {
    if (typeof raw[key] === 'boolean') out[key] = raw[key]
  }
  if ([0, 1, 7, 30].includes(Number(raw.historyDays))) out.historyDays = Number(raw.historyDays)
  if (typeof raw.historyExclusions === 'string') out.historyExclusions = raw.historyExclusions.slice(0, 512)
  if (raw.shortcuts !== undefined) out.shortcuts = sanitizeKeys(raw.shortcuts)
  if (raw.profileShortcuts && typeof raw.profileShortcuts === 'object') {
    out.profileShortcuts = Object.fromEntries(
      Object.entries(raw.profileShortcuts)
        .filter(([id, keys]) => id && id.length <= 120 && keys && typeof keys === 'object')
        .slice(0, 100)
        .map(([id, keys]) => [id, sanitizeKeys(keys)])
    )
  }
  if (typeof raw.groupBroadcast === 'boolean') {
    out.groupBroadcast = raw.groupBroadcast
  }
  if (typeof raw.sidebarVisible === 'boolean') {
    out.sidebarVisible = raw.sidebarVisible
  }
  if (typeof raw.gpuOnDemand === 'boolean') out.gpuOnDemand = raw.gpuOnDemand
  if (typeof raw.gpuRendering === 'boolean') {
    out.gpuRendering = raw.gpuRendering
  }
  if (typeof raw.osc52Copy === 'boolean') {
    out.osc52Copy = raw.osc52Copy
  }
  if (Array.isArray(raw.customAgents)) {
    const list: CustomAgent[] = []
    for (const c of raw.customAgents) {
      if (typeof c !== 'object' || c === null) continue
      const r = c as Record<string, unknown>
      if (typeof r.id !== 'string' || !AGENT_ID_RE.test(r.id)) continue
      if (typeof r.name !== 'string') continue
      const name = r.name
        .replace(/[\u0000-\u001f\u007f]/g, '')
        .trim()
        .slice(0, AGENT_NAME_MAX)
      if (!name) continue
      if (!validAgentArgs(r.argv)) continue
      const argv = [...r.argv]
      if (list.some((x) => x.id === r.id)) continue
      list.push({ id: r.id, name, argv })
    }
    out.customAgents = list.slice(0, CUSTOM_AGENTS_MAX)
  }
  if (Array.isArray(raw.hiddenAgents)) {
    const seen = new Set<string>()
    for (const h of raw.hiddenAgents) {
      if (typeof h === 'string' && AGENT_ID_RE.test(h)) seen.add(h)
    }
    out.hiddenAgents = [...seen].slice(0, 64)
  }
  if (Array.isArray(raw.connections)) out.connections = connections(raw.connections)
  if ([2, 5, 10].includes(Number(raw.snapshotCount))) out.snapshotCount = Number(raw.snapshotCount)
  if ([-1, 0, 1, 5, 15, 30].includes(Number(raw.idleMinutes))) out.idleMinutes = Number(raw.idleMinutes)
  if (raw.fontSize !== undefined) {
    const n = Math.round(Number(raw.fontSize))
    if (Number.isFinite(n)) out.fontSize = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, n))
  }
  // 回滚行数：与 fontSize 同款取整钳制（取值域与依据见 shared 的常量注释）
  if ([0, 20000, 50000, 100000, 200000].includes(Number(raw.scrollbackBudget)))
    out.scrollbackBudget = Number(raw.scrollbackBudget)
  if (raw.scrollbackLines !== undefined) {
    const n = Math.round(Number(raw.scrollbackLines))
    if (Number.isFinite(n)) {
      out.scrollbackLines = Math.min(SCROLLBACK_MAX, Math.max(SCROLLBACK_MIN, n))
    }
  }
  return out
}
