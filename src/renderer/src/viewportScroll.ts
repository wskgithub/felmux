import type { Terminal } from '@xterm/xterm'

interface Viewport {
  _ignoreNextScrollEvent: boolean
  _lastScrollTop: number
  _currentRowHeight: number
}

// xterm 5.5 ignores the event following a programmatic scroll. At fractional
// display scales the browser can round a write to the *existing* position and
// send no event. Only release this stale flag immediately before user input.
// Leave real pending moves, mouse reporting and unfamiliar internals alone.
export function releaseRoundedScroll(term: Terminal, element: HTMLElement) {
  const vp = (term as unknown as { _core?: { viewport?: Viewport } })._core?.viewport
  if (vp?._ignoreNextScrollEvent !== true || !(vp._currentRowHeight > 0)) return
  const buffer = term.buffer.active
  if (buffer.type !== 'normal' || term.modes.mouseTrackingMode !== 'none') return
  const error = Math.abs(vp._lastScrollTop - buffer.viewportY * vp._currentRowHeight)
  if (error > 0 && error < 1 && vp._lastScrollTop === element.scrollTop &&
      Object.getOwnPropertyDescriptor(vp, '_ignoreNextScrollEvent')?.writable) {
    vp._ignoreNextScrollEvent = false
  }
}
