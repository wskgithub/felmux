import { createContext, useContext, useEffect, useRef } from 'react'
import type { Terminal } from '@xterm/xterm'
import { actions, combo, type Action, type Overrides } from '../../../shared/shortcuts'
import { api, type AppSettings } from '../app/api'
import { enhanced } from '../terminal/keyboard'

export type Tool = 'tabs' | 'global' | 'workspaces' | 'history' | 'resources'
type Tools = { keys: Overrides; open: (tool: Tool) => void }
export const ShortcutContext = createContext<Tools>({ keys: {}, open: () => {} })

export function useShortcutHints() {
  const { keys, open } = useContext(ShortcutContext)
  const hint = (a: Action) => combo(keys, a)
  const title = (label: string, a: Action) => hint(a) ? label + ' (' + hint(a) + ')' : label
  return { hint, title, open }
}

export function keyChord(e: KeyboardEvent): string {
  if (e.isComposing || e.keyCode === 229 || e.metaKey || !(e.ctrlKey || e.altKey || e.shiftKey)) return ''
  const key = /^(Key[A-Z]|Digit[0-9])$/.test(e.code) ? e.code.slice(-1)
    : ['ArrowLeft', 'ArrowUp', 'ArrowRight', 'ArrowDown'][e.keyCode - 37] ??
      (e.key.length === 1 ? e.key.toUpperCase() : e.key)
  return (e.ctrlKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey ? 'Shift+' : '') + key
}

interface Handlers {
  settings: AppSettings
  passthrough: boolean
  settingsOpen: boolean
  terminal: () => Terminal | undefined
  escape: () => void
  run: (a: Action) => void
}

// Dialogs share one host. Keep permission prompts non-modal for terminal typing.
export function activeDialog() {
  return document.getElementById('app-dialogs')?.querySelector('.perm-overlay[data-dialog], .utility-overlay')
}

// Only inspect controls when cycling between them. Terminal Tab still goes
// through xterm until the user explicitly enters a permission request.
function wrapTab(e: KeyboardEvent, root: Element) {
  if (e.key !== 'Tab' || e.altKey || e.ctrlKey || e.metaKey) return
  const controls = Array.from(root.querySelectorAll<HTMLElement>(
    'button,input,select,textarea,a[href],[tabindex]'
  )).filter(el => el.tabIndex >= 0 && !el.matches(':disabled') && el.getClientRects().length)
  const first = controls[0]
  const last = controls[controls.length - 1]
  if (!first || !last) return
  if (controls.includes(document.activeElement as HTMLElement) && document.activeElement !== (e.shiftKey ? first : last)) return
  e.preventDefault()
  e.stopPropagation()
  ;(e.shiftKey ? last : first).focus()
}

export function useShortcuts(options: Handlers) {
  const ref = useRef(options)
  ref.current = options
  useEffect(()=>{
    const globalActions = ['quit','palette','settings','plugins','workspaces'] as const
    const keys = options.settings.shortcuts
    return api.onPanelShortcut(globalActions.map(a=>combo(keys,a)).filter(Boolean), chord=>{
      if(!document.activeElement?.matches('iframe.plugin-panel-frame') ||
        document.getElementById('app-dialogs')?.firstElementChild || document.getElementById('recording-shortcut')) return
      const action=globalActions.find(a=>combo(ref.current.settings.shortcuts,a)===chord)
      if(action)ref.current.run(action)
    })
  },[options.settings.shortcuts])
  // 捕获阶段统一分派，禁用的组合键不会再被单个 xterm 的旧绑定截获。
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return
      const overlay = activeDialog()
      if (overlay) {
        wrapTab(e, overlay)
        if (e.defaultPrevented) return
        if (e.target instanceof Element && e.target.closest('.xterm')) {
          e.preventDefault()
          e.stopPropagation()
          overlay.querySelector<HTMLElement>('input,button')?.focus()
        }
        return
      }
      if (document.getElementById('recording-shortcut')) return
      const request = document.getElementById('permission-request')
      if (request && request.contains(e.target as Node)) {
        wrapTab(e, request)
        return
      }
      if (request && e.key === 'F6' && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault()
        e.stopPropagation()
        request.querySelector<HTMLElement>('[data-key=perm-deny]')?.focus()
        return
      }
      if (e.key === 'Escape' && ref.current.settingsOpen) {
        if (document.querySelector('.palette, .ctx-menu, .settings[data-searching]')) return
        if (e.target instanceof HTMLInputElement && e.target.closest('.plugin-query') && e.target.value) return
        ref.current.escape()
        return
      }
      const chord = keyChord(e)
      if (!chord) return
      const { settings, terminal } = ref.current
      const action = actions.find((a) => combo(settings.shortcuts, a) === chord)
      const inside = e.target instanceof Element && !!e.target.closest('.xterm')
      if (inside && ref.current.passthrough && action !== 'passthrough') return
      if (!action) {
        if (inside && chord === 'Shift+Enter' && settings.shiftEnterCsi && !enhanced(terminal())) {
          e.preventDefault()
          e.stopPropagation()
          terminal()?.input('\x1b[13;2u', true)
        }
        return
      }
      if (!inside && ['copy', 'copyAlt', 'primary', 'paste', 'earlier', 'later', 'bottom'].includes(action)) return
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat && ['quit', 'close', 'paste', 'primary', 'newTab', 'splitH', 'splitV', 'passthrough', 'reopen', 'detach', 'merge'].includes(action)) return
      ref.current.run(action)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
}
