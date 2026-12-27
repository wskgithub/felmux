import type { Terminal } from '@xterm/xterm'

let Graphemes: typeof import('@xterm/addon-unicode-graphemes').UnicodeGraphemesAddon | undefined

// Prepare the optional width tables before mounting a saved grapheme profile
// or exposing its settings switch. Output must never race a width change.
export async function prepareGraphemes() {
  Graphemes ??= (await import('@xterm/addon-unicode-graphemes')).UnicodeGraphemesAddon
}

export function selectUnicode(term: Terminal, enabled: boolean) {
  const unicode = term.unicode
  const version = enabled ? '15-graphemes' : '11'
  if (unicode.activeVersion === version) return
  if (enabled && !unicode.versions.includes(version)) {
    if (!Graphemes) throw Error('Grapheme tables not loaded')
    term.loadAddon(new Graphemes())
  }
  if (unicode.activeVersion !== version) unicode.activeVersion = version
}
