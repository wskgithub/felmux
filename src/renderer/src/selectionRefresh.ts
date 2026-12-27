import type { Terminal } from '@xterm/xterm'

type Position = [number, number] | undefined
interface RenderService {
  _selectionState: { start: Position; end: Position }
  handleSelectionChanged(start: Position, end: Position, column: boolean): void
}

// xterm 5.5 SelectionService requests a selection redraw on every scroll, even
// without a selection. Its DOM renderer redraws every cell (including hidden,
// zero-width glyphs). Skip only empty -> empty. Actual selection changes, the
// first clear, scrolling with a selection, and regular row invalidation stay intact.
export function skipEmptySelectionRefresh(terminal: Terminal): () => void {
  const service = (terminal as unknown as { _core?: { _renderService?: RenderService } })._core
    ?._renderService
  const state = service?._selectionState
  if (
    !service ||
    !state ||
    typeof state !== 'object' ||
    !('start' in state) ||
    !('end' in state) ||
    typeof service.handleSelectionChanged !== 'function' ||
    !Object.isExtensible(service)
  )
    return () => {}
  const original = service.handleSelectionChanged
  const refresh: RenderService['handleSelectionChanged'] = (start, end, column) => {
    const previous = service._selectionState
    if (!start && !end && previous === state && !previous.start && !previous.end) return
    original.call(service, start, end, column)
  }
  service.handleSelectionChanged = refresh
  return () => {
    if (service.handleSelectionChanged === refresh) service.handleSelectionChanged = original
  }
}
