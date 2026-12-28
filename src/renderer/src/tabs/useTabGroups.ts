import { useState, useRef, useEffect, type Dispatch, type SetStateAction, type MutableRefObject } from 'react'
import { nextGroupColor, nextGroupName, type TabGroup, type TermInfo } from '../app/api'
import type { SideDropTarget } from './Sidebar'
import { canReorder, takeTabOut, togglePinned } from './tabModel'
export function useTabGroups(
  tabsRef: MutableRefObject<TermInfo[]>,
  setTabs: Dispatch<SetStateAction<TermInfo[]>>,
  enabled: boolean
) {
  // 标签分组：UI 态由渲染层维护，经 session:sync 上报主进程随会话持久化（跨重启恢复）
  const [groups, setGroups] = useState<TabGroup[]>([])
  // 广播中的组 id：纯运行时态，刻意不进 session:sync——重启/重开应用后广播一律
  // 复位为关，避免用户忘记广播仍开着而把密码敲进多台机器
  const [pausedGroup, pauseBroadcast] = useState('')
  const [broadcastGroups, setBroadcastGroups] = useState<Set<string>>(() => new Set())
  const broadcastRef = useRef(new Set<string>())
  broadcastRef.current = broadcastGroups
  const groupsRef = useRef<TabGroup[]>([])
  groupsRef.current = groups
  // 总开关关闭时广播态全部撤下（设置页即时生效）：组头开关随 UI 消失，
  // 残留的广播组会让输入悄悄复制，必须显式清空
  useEffect(() => {
    if (!enabled) {
      setBroadcastGroups(new Set())
      pauseBroadcast('')
    }
  }, [enabled])

  // 组内最后一个成员离开（关闭/移出/固定）时组自动消失
  const pruneGroups = (ts: TermInfo[]) => {
    setGroups((gs) => {
      const live = new Set(ts.map((t) => t.groupId).filter((g): g is string => !!g))
      const next = gs.filter((g) => live.has(g.id))
      if (next.length !== gs.length) groupsRef.current = next
      return next.length === gs.length ? gs : next
    })
  }

  const reorder = (from: number, to: number) => {
    setTabs((ts) => {
      if (from === to || !canReorder(ts[from], ts[to])) return ts
      const next = [...ts]
      const [moved] = next.splice(from, 1)
      next.splice(to, 0, moved)
      return next
    })
  }

  // ── 固定/分组操作。不变量：固定标签是数组头部连续块、同组标签连续、固定标签永无 groupId ──

  // 固定：移到固定块尾并移出原组（固定与分组互斥）；取消固定：移到未固定区头部
  const togglePin = (id: string) => {
    const next = togglePinned(tabsRef.current, id)
    setTabs(next)
    pruneGroups(next)
  }
  // 归入新组：同步建组（默认名+轮选色）并返回组对象，供 TabBar 把组头置入重命名编辑态
  const addToNewGroup = (id: string): TabGroup | undefined => {
    const item = takeTabOut(tabsRef.current, id)
    if (!item || item.tab.pinned) return
    const group: TabGroup = {
      id: crypto.randomUUID(),
      name: nextGroupName(groupsRef.current),
      color: nextGroupColor(groupsRef.current)
    }
    setGroups((gs) => [...gs, group])
    const { list, tab, insertAt } = item
    const next = [...list.slice(0, insertAt), { ...tab, groupId: group.id }, ...list.slice(insertAt)]
    setTabs(next)
    // 原组可能因此变空（换组场景）
    pruneGroups(next)
    return group
  }

  // 移入既有组：改组并挪到目标组块末尾
  const moveToGroup = (id: string, gid: string) => {
    const item = takeTabOut(tabsRef.current, id)
    if (!item || item.tab.pinned || !groupsRef.current.some((g) => g.id === gid)) return
    const { list, tab } = item
    let at = list.length
    for (let i = 0; i < list.length; i++) if (list[i].groupId === gid) at = i + 1
    const next = [...list.slice(0, at), { ...tab, groupId: gid }, ...list.slice(at)]
    setTabs(next)
    pruneGroups(next)
  }

  // 移出组：挪到原组块右侧（原地清组会切断组）
  const removeFromGroup = (id: string) => {
    const item = takeTabOut(tabsRef.current, id)
    if (!item) return
    const { list, tab, insertAt } = item
    const next = [...list.slice(0, insertAt), { ...tab, groupId: undefined }, ...list.slice(insertAt)]
    setTabs(next)
    pruneGroups(next)
  }

  // 解散组：成员就地变回未分组（连续块整体清组不会切断任何东西，无需挪位）
  const dissolveGroup = (gid: string) => {
    setTabs(tabsRef.current.map((t) => (t.groupId === gid ? { ...t, groupId: undefined } : t)))
    setGroups((gs) => gs.filter((g) => g.id !== gid))
    setBroadcastGroups((bs) => {
      if (!bs.has(gid)) return bs
      const next = new Set(bs)
      next.delete(gid)
      return next
    })
  }

  // 组内广播开关（总开关 groupBroadcast 开启时组头/组菜单可见）
  const toggleGroupBroadcast = (gid: string) => {
    pauseBroadcast((paused) => (paused === gid ? '' : paused))
    setBroadcastGroups((bs) => {
      const next = new Set(bs)
      if (next.has(gid)) next.delete(gid)
      else next.add(gid)
      return next
    })
  }

  // 侧栏树拖拽落点执行（不变量仍由本组件单点维护）：
  // 组头落点 = 入组（固定标签永不入组、同组无意义，静默忽略）；标签行落点 =
  // 同父（固定态与分组都相同）重排；分组标签落到未分组行 = 出组后插到目标旁
  //（单次数组操作完成，避免两次 setTabs 之间索引漂移）
  const sidebarDrop = (fromId: string, target: SideDropTarget) => {
    const ts = tabsRef.current
    const from = ts.find((t) => t.id === fromId)
    if (!from) return
    if (target.kind === 'group') {
      if (from.pinned || from.groupId === target.groupId) return
      moveToGroup(fromId, target.groupId)
      return
    }
    const to = ts.find((t) => t.id === target.id)
    if (!to || to.id === fromId) return
    if (canReorder(from, to)) {
      reorder(
        ts.findIndex((t) => t.id === fromId),
        ts.findIndex((t) => t.id === to.id)
      )
      return
    }
    // 其余组合（未分组入组行走菜单/拖组头、固定↔未固定交叉）静默忽略
    if (!from.groupId || to.groupId || !!from.pinned !== !!to.pinned) return
    const item = takeTabOut(ts, fromId)
    if (!item) return
    const { list, tab, insertAt } = item
    const cleared = [...list.slice(0, insertAt), { ...tab, groupId: undefined }, ...list.slice(insertAt)]
    const src = cleared.findIndex((t) => t.id === fromId)
    const dst = cleared.findIndex((t) => t.id === to.id)
    if (src < 0 || dst < 0) return
    const next = [...cleared]
    const [moved] = next.splice(src, 1)
    next.splice(dst, 0, moved)
    setTabs(next)
    pruneGroups(next)
  }

  const renameGroup = (gid: string, name: string) => {
    setGroups((gs) => gs.map((g) => (g.id === gid ? { ...g, name } : g)))
  }

  const setGroupColor = (gid: string, color: string) => {
    setGroups((gs) => gs.map((g) => (g.id === gid ? { ...g, color } : g)))
  }

  const toggleGroupCollapse = (gid: string) => {
    setGroups((gs) => gs.map((g) => (g.id === gid ? { ...g, collapsed: !g.collapsed } : g)))
  }

  return {
    groups,
    setGroups,
    groupsRef,
    pausedGroup,
    pauseBroadcast,
    broadcastGroups,
    broadcastRef,
    pruneGroups,
    reorder,
    togglePin,
    addToNewGroup,
    moveToGroup,
    removeFromGroup,
    dissolveGroup,
    toggleGroupBroadcast,
    sidebarDrop,
    renameGroup,
    setGroupColor,
    toggleGroupCollapse
  }
}
