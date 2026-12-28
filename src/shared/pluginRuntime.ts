import type { PluginInfo, TerminalScope } from './types'
import { language } from './i18n'

export function activationState(p: PluginInfo, requested: boolean) {
  if (p.disabled || !p.entry || !p.requestId) return 'disabled'
  if (p.permDecision?.denied && p.permissions?.terminal?.length) return 'denied'
  if (p.activation === 'panel' && !requested) return 'idle'
  if (p.permDecision && !p.permDecision.decided) return 'prompt'
  return 'running'
}

export function allowedMethod(p: PluginInfo, method: string, args: unknown[]) {
  const granted = (scope: TerminalScope) =>
    !!(
      p.permDecision?.decided &&
      !p.permDecision.denied &&
      !p.permDecision.omit?.includes(scope) &&
      p.permissions?.terminal?.includes(scope)
    )
  switch (method) {
    case 'insights.system':
      return granted('system')
    case 'insights.previewChange':
      return p.id === 'git-workbench' && !!p.builtin && granted('git')
    case 'insights.git':
      return granted('git')
    case 'workspace.active':
      return granted('tabs')
    case 'editor.selection':
      return granted('selection')
    case 'on':
      if (args[0] === 'task-completed') return granted('tasks')
      return typeof args[0] === 'string' && (!args[0].startsWith('tab-') || granted('tabs'))
    case 'tabs.list':
    case 'tabs.active':
    case 'tabs.activate':
    case 'terminals.cwd':
      return granted('tabs')
    case 'tabs.create':
      return granted('create')
    case 'sub':
      return granted('output')
    case 'terminals.write':
      return granted('input')
    default:
      return !Object.hasOwn(Object.prototype, method)
  }
}

export function pluginLabel(p: {
  name: string
  description?: string
  panel?: { title: string }
  locale?: { name?: string; description?: string; title?: string }
}) {
  const local = language() === 'en' ? p.locale : undefined
  return {
    name: local?.name ?? p.name,
    description: local?.description ?? p.description,
    title: local?.title ?? p.panel?.title ?? p.name
  }
}

// Versions are validated at the package boundary. Compare decimal fields as
// strings to keep long version components precise.
export function compareVersions(left = '', right = '') {
  const parts = (s: string) => s.replace('-', '.').split('.')
  const a = parts(left),
    b = parts(right)
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i],
      y = b[i]
    if (x === y) continue
    if (x === undefined || y === undefined) return (i === 3 ? 1 : -1) * (x === undefined ? 1 : -1)
    const xn = /^\d+$/.test(x),
      yn = /^\d+$/.test(y)
    if (xn !== yn) return xn ? -1 : 1
    if (xn && x.length !== y.length) return x.length - y.length
    return x < y ? -1 : 1
  }
  return 0
}
