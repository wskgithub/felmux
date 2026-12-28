import { useEffect, useMemo, useRef, useState } from 'react'
import type { PaneGeom, TermInfo } from '../app/api'
import { activePane } from '../panes/panes'

const LIMIT = 6
const NONE = new Set<string>()

// The GPU cache owns renderers only. Dropping one leaves the same live xterm,
// scrollback, selection, input modes and process in place.
export function gpuTargets(
  active: string,
  focused: string | undefined,
  tabs: TermInfo[],
  layouts: Record<string, PaneGeom[]>,
  previous: Set<string>
): Set<string> {
  if (!active) return NONE
  const panes = layouts[active] ?? []
  const next = new Set([activePane(active, panes, focused)])
  if (!panes.some((p) => p.zoomed)) {
    for (const p of panes) if (next.size < LIMIT) next.add(p.id)
  }
  // Large workspaces keep one previous pane warm for rapid back-and-forth.
  // Visible splits always have priority and can still use all six contexts.
  const capacity = tabs.length > LIMIT ? Math.min(LIMIT, next.size + 1) : LIMIT
  const live = new Set(tabs.flatMap(({ id }) => layouts[id]?.map((p) => p.id) ?? [id]))
  for (const id of previous) if (next.size < capacity && live.has(id)) next.add(id)
  return next
}

export function useGpuPanes(
  enabled: boolean,
  active: string,
  focused: string | undefined,
  tabs: TermInfo[],
  layouts: Record<string, PaneGeom[]>
) {
  // Track recent IDs even with GPU off. Re-enabling it should restore the
  // same small workspace without keeping any GL resources alive meanwhile.
  const recent = useRef(NONE)
  const crowded = tabs.length > LIMIT
  const [settled, setSettled] = useState('')
  useEffect(() => {
    if (!enabled || !crowded) return
    // Wait for the selected tab to settle. Pane resize or title notifications
    // must not restart this clock and starve promotion.
    const timer = window.setTimeout(() => setSettled(active), 250)
    return () => window.clearTimeout(timer)
  }, [active, crowded, enabled])
  const targets = useMemo(() => {
    const cache = recent.current
    const next = gpuTargets(active, focused, tabs, layouts, cache)
    const ids = [...next]
    if (crowded && active && settled !== active && !cache.has(ids[0])) return cache
    if (ids.length === cache.size && [...cache].every((id, i) => id === ids[i])) return cache
    return next
  }, [active, crowded, focused, layouts, settled, tabs])
  useEffect(() => {
    recent.current = targets
  }, [targets])
  return enabled ? targets : NONE
}
