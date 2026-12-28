import type { PaneGeom } from '../app/api'

// 首次布局前首窗格沿用标签 ID。拿到布局后只允许落到仍存活的窗格，
// 不能把已关闭的首窗格当成恢复目标。
export function activePane(tabId: string, panes?: PaneGeom[], focused?: string): string {
  if (!panes?.length) return focused ?? tabId
  return panes.find((p) => p.zoomed)?.id ??
    panes.find((p) => p.id === focused)?.id ??
    panes.find((p) => p.active)?.id ??
    panes[0]!.id
}

export function ownerTab(layouts: Record<string, PaneGeom[]>, paneId: string): string | undefined {
  return Object.keys(layouts).find((id) => layouts[id].some((p) => p.id === paneId))
}

// 同组每个标签只写一个窗格。发起端保留实际输入来源，其他标签各自解析焦点。
export function inputTargets(
  paneId: string,
  tabs: { id: string; groupId?: string }[],
  layouts: Record<string, PaneGeom[]>,
  focused: Record<string, string>,
  broadcast: Set<string>
): string[] {
  const source = ownerTab(layouts, paneId) ?? paneId
  const group = tabs.find((t) => t.id === source)?.groupId
  if (!group || !broadcast.has(group)) return [paneId]
  return tabs.filter((t) => t.groupId === group)
    .map(({ id }) => id === source ? paneId : activePane(id, layouts[id], focused[id]))
}
