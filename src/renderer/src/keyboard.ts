import type { Terminal } from '@xterm/xterm'

// https://sw.kovidgoyal.net/kitty/keyboard-protocol/  扩展仅在程序协商后生效。
// 不把设备应答送入广播通道；主屏与备用屏分别维护有界栈。
const special = new Map(Object.entries({
  Escape: 27, Enter: 13, Tab: 9, Backspace: 127,
  CapsLock: 57358, ScrollLock: 57359, NumLock: 57360, PrintScreen: 57361, Pause: 57362, ContextMenu: 57363,
  ShiftLeft: 57441, ControlLeft: 57442, AltLeft: 57443, MetaLeft: 57444,
  ShiftRight: 57447, ControlRight: 57448, AltRight: 57449, MetaRight: 57450
}))
const functional = new Map(Object.entries({
  ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D', Home: 'H', End: 'F',
  Insert: '2~', Delete: '3~', PageUp: '5~', PageDown: '6~',
  F1: 'P', F2: 'Q', F3: '13~', F4: 'S', F5: '15~', F6: '17~', F7: '18~',
  F8: '19~', F9: '20~', F10: '21~', F11: '23~', F12: '24~'
}))
const bases = new Map(Object.entries({
  Backquote: '\x60', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/'
}))
function encode(e: KeyboardEvent, flags: number) {
  const all = !!(flags & 8)
  const printable = [...e.key].length === 1
  const text = printable && !e.ctrlKey && !e.altKey && !e.metaKey
  const modifier = e.key === 'Shift' || e.key === 'Alt' || e.key === 'Control' || e.key === 'Meta'
  const mods = Number(e.shiftKey) + 2 * Number(e.altKey) + 4 * Number(e.ctrlKey) + 8 * Number(e.metaKey)
  if (!all && (modifier || text || (!mods && ['Backspace', 'Enter', 'Tab'].includes(e.key)))) return
  if (!all && !(flags & 1) && !functional.has(e.key)) return
  if (!all && !mods && !(flags & 2) && functional.has(e.key)) return
  const event = flags & 2 ? (e.type === 'keyup' ? ':3' : e.repeat ? ':2' : '') : ''
  const param = mods || event ? ';' + (mods + 1) + event : ''
  const fn = functional.get(e.key)
  if (fn) return '\x1b[' + (fn.slice(0, -1) || (param ? '1' : '')) + param + fn.slice(-1)
  const base = /^(Key[A-Z]|Digit[0-9])$/.test(e.code) ? e.code.slice(-1).toLowerCase() : bases.get(e.code)
  const actual = printable && e.key.toLowerCase() !== e.key.toUpperCase() ? e.key.toLowerCase() : undefined
  const num = special.get(e.key) ?? special.get(e.code) ??
    (printable ? (actual || (e.shiftKey && base) || e.key).codePointAt(0) : undefined)
  if (!num) return
  const shifted = flags & 4 && printable && e.shiftKey && e.key.codePointAt(0) !== num ? e.key.codePointAt(0) : undefined
  const layout = flags & 4 && base && base.codePointAt(0) !== num ? base.codePointAt(0) : undefined
  const alt = layout ? ':' + (shifted ?? '') + ':' + layout : shifted ? ':' + shifted : ''
  const body = all && flags & 16 && text && e.type !== 'keyup' ? ';' + e.key.codePointAt(0) : ''
  return '\x1b[' + num + alt + (param || (body ? ';' : '')) + body + 'u'
}

const negotiated = new WeakMap<Terminal, () => number>()
export const enhanced = (t?: Terminal) => !!(t && negotiated.get(t)?.())

export function keyboard(t: Terminal, reply: (data: string) => void) {
  const stacks = { normal: [0], alternate: [0] }
  const current = () => stacks[t.buffer.active.type]
  const flags = () => current().at(-1) ?? 0
  const pressed = new Set<string>()
  negotiated.set(t, flags)
  for (const prefix of ['?', '>', '<', '=']) {
    t.parser.registerCsiHandler({ prefix, final: 'u' }, ([bits, mode]) => {
      const stack = current()
      const value = typeof bits === 'number' ? bits : 0
      if (prefix === '?') reply('\x1b[?' + flags() + 'u')
      if (prefix === '>') {
        if (stack.length >= 32) stack.shift()
        stack.push(value & 31)
      }
      if (prefix === '<') {
        stack.length = Math.max(0, stack.length - (value || 1))
        if (!stack.length) stack.push(0)
      }
      if (prefix === '=') {
        const next = mode === 2 ? flags() | value : mode === 3 ? flags() & ~value : value
        stack[stack.length - 1] = next & 31
      }
      return true
    })
  }
  t.parser.registerEscHandler({ final: 'c' }, () => {
    stacks.normal = [0]
    stacks.alternate = [0]
    pressed.clear()
    return false
  })
  t.textarea?.addEventListener('blur', () => pressed.clear())
  return (e: KeyboardEvent) => {
    if (e.type !== 'keydown' && e.type !== 'keyup') return false
    if (!flags() || e.isComposing || e.keyCode === 229 || e.getModifierState('AltGraph')) return false
    if (e.type === 'keyup' && (!pressed.delete(e.code) || !(flags() & 2))) return false
    const data = encode(e, flags())
    if (!data) return false
    if (e.type === 'keydown') pressed.add(e.code)
    e.preventDefault()
    e.stopPropagation()
    t.input(data, true)
    return true
  }
}
