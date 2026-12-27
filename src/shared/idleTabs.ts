import type { PaneSummary, TermInfo } from './types'

export const PRESSURE_ONLY = -1

// MemAvailable includes reclaimable cache. Missing or invalid data never
// authorizes reclaiming a tab.
export function memoryIsLow(info: string): boolean {
  const total = Number(/^MemTotal:\s+(\d+) kB$/m.exec(info)?.[1])
  const available = Number(/^MemAvailable:\s+(\d+) kB$/m.exec(info)?.[1])
  return total > 0 && available * 10 < total
}

export function idleCandidates(
  tabs: TermInfo[], active: string, index: Pick<PaneSummary, 'id' | 'tabId' | 'running'>[],
  seen: Map<string, number>, cutoff: number, canSuspend: (id: string) => boolean,
  expected: (tabId: string) => string[]
) {
  const idle = new Map<string, Set<string>>()
  const busy = new Set<string>()
  for (const { tabId, id, running } of index) {
    if (running || !canSuspend(id)) busy.add(tabId)
    const members = idle.get(tabId) ?? new Set<string>()
    members.add(id)
    idle.set(tabId, members)
  }
  return tabs.filter(t => {
    if (t.id === active || t.pinned || t.groupId || busy.has(t.id) ||
        (seen.get(t.id) ?? Infinity) > cutoff) return false
    // A split may have changed while tmux was listing panes. Skip a
    // partial snapshot rather than dropping a pane's local state.
    const ids = idle.get(t.id)
    if (!ids?.size) return false
    const panes = expected(t.id)
    return ids.size === panes.length && panes.every(id => ids.has(id))
  }).map(t => t.id)
}
