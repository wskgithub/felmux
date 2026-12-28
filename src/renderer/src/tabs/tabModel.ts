import type { TermInfo } from '../app/api'
// 拉回前台时守住「固定块在头部连续、同组连续」。固定与分组互斥
export function insertTab(ts: TermInfo[], tab: TermInfo): TermInfo[] {
  if (tab.pinned) {
    let anchor = -1
    for (let i = 0; i < ts.length; i++) if (ts[i]!.pinned) anchor = i
    const next = [...ts]
    next.splice(anchor + 1, 0, { ...tab, groupId: undefined })
    return next
  }
  if (tab.groupId) {
    let at = -1
    for (let i = 0; i < ts.length; i++) if (ts[i]!.groupId === tab.groupId) at = i
    if (at < 0) return [...ts, tab]
    const next = [...ts]
    next.splice(at + 1, 0, tab)
    return next
  }
  return [...ts, tab]
}
// 摘出标签并给出插回锚点：原本在组内则锚在原组块末尾之后（原地改组会把同组切成
// 前后两段，破坏「同组连续」不变量），未分组则锚在原位置
export function takeTabOut(
  ts: TermInfo[],
  id: string
): { list: TermInfo[]; tab: TermInfo; insertAt: number } | undefined {
  const idx = ts.findIndex((t) => t.id === id)
  if (idx < 0) return
  const tab = ts[idx]
  const list = ts.filter((_, i) => i !== idx)
  let insertAt = idx
  if (tab.groupId) {
    let last = -1
    for (let i = 0; i < list.length; i++) if (list[i].groupId === tab.groupId) last = i
    if (last >= 0) insertAt = last + 1
  }
  return { list, tab, insertAt }
}

export function togglePinned(ts: TermInfo[], id: string) {
  const t = ts.find((x) => x.id === id)
  if (!t) return ts
  const rest = ts.filter((x) => x.id !== id)
  // 锚点 = 其余标签里最后一个固定标签：固定插到它后面（固定块尾），取消固定也插到它后面（未固定区头）
  let anchor = -1
  for (let i = 0; i < rest.length; i++) if (rest[i].pinned) anchor = i
  const updated: TermInfo = t.pinned ? { ...t, pinned: false } : { ...t, pinned: true, groupId: undefined }

  return [...rest.slice(0, anchor + 1), updated, ...rest.slice(anchor + 1)]
}

// 老会话和新标签可能省略 pinned，取消固定后则会显式写入 false。
export function canReorder(a: TermInfo | undefined, b: TermInfo | undefined) {
  return !!a && !!b && !!a.pinned === !!b.pinned && a.groupId === b.groupId
}
