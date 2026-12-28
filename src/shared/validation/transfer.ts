import type { AppSettings, PluginInfo, ThemeDef } from '../types'
import { DEFAULT_SETTINGS } from '../defaults/settings'
import { sanitize } from './preferences'

// 只迁移偏好。快捷键值仍须通过标准校验，不带出 SSH、授权、历史和启动命令。
export const portableKeys = [
  'language',
  'theme',
  'fontFamily',
  'fontSize',
  'darkTheme',
  'lightTheme',
  'importedThemes',
  'shortcuts',
  'profileShortcuts',
  'scrollbackLines',
  'scrollbackBudget',
  'shiftEnterCsi',
  'graphemes',
  'gpuRendering',
  'gpuOnDemand',
  'sidebarVisible',
  'statusBar',
  'statusDirectory',
  'statusGit',
  'statusTask',
  'tabPreview',
  'idleMinutes',
  'preferActive',
  'hiddenAgents'
] as const satisfies readonly (keyof AppSettings)[]
export const maxTransfer = 2 * 1024 * 1024
export const transferVersion = 'felmux.preferences.v1'
export function transferSettings(settings: AppSettings, themes: ThemeDef[], includeAgents: boolean) {
  const selected = themes.filter(
    (t) => !t.builtin && !t.id.includes('/') && [settings.darkTheme, settings.lightTheme].includes(t.id)
  )
  return {
    ...Object.fromEntries(portableKeys.map((key) => [key, settings[key]])),
    importedThemes: selected,
    ...(includeAgents ? { customAgents: settings.customAgents } : {})
  }
}
export const pluginList = (plugins: PluginInfo[]) =>
  plugins.map(({ id, version }) => ({ id, version: version ?? '' }))

export function parseTransfer(raw: string) {
  if (new TextEncoder().encode(raw).length > maxTransfer) throw Error('size')
  const doc = JSON.parse(raw)
  const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value)
  if (
    !isRecord(doc) ||
    doc.format !== transferVersion ||
    !isRecord(doc.settings) ||
    !Array.isArray(doc.workspaces) ||
    doc.workspaces.length > 100 ||
    !Array.isArray(doc.plugins) ||
    doc.plugins.length > 512
  )
    throw Error('format')
  const settings = doc.settings
  const keys = new Set<string>([...portableKeys, 'customAgents'])
  if (
    Object.keys(settings).some((k) => !keys.has(k)) ||
    !portableKeys.every((k) => Object.hasOwn(settings, k))
  )
    throw Error('keys')
  const cleaned = sanitize(settings, DEFAULT_SETTINGS)
  const patch: Partial<AppSettings> = {}
  // 对象属性顺序不影响比较。拒绝钳制、字段丢弃和错误类型，避免预览与生效值不一致。
  const normalize = (v: unknown): string =>
    JSON.stringify(v, (_key, x) =>
      isRecord(x)
        ? Object.fromEntries(
            Object.keys(x)
              .sort()
              .map((k) => [k, x[k]])
          )
        : x
    )
  for (const key of [...portableKeys, 'customAgents'] as const) {
    if (!Object.hasOwn(settings, key)) continue
    if (normalize(settings[key]) !== normalize(cleaned[key])) throw Error('value')
    Object.assign(patch, { [key]: cleaned[key] })
  }
  if (patch.customAgents?.some((a) => !a.id.startsWith('c-'))) throw Error('agent')
  const plugins = doc.plugins.map((item: unknown) => {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      !/^[a-z0-9][a-z0-9-]{0,63}$/.test(item.id) ||
      typeof item.version !== 'string' ||
      item.version.length > 100
    )
      throw Error('plugin')
    return { id: item.id, version: item.version }
  })
  return { patch, plugins, workspaces: doc.workspaces as unknown[] }
}
