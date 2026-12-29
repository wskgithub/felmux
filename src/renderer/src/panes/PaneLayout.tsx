import { tr } from '../../../shared/i18n'
import { useShortcutHints } from '../commands/useShortcuts'
import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Terminal } from '@xterm/xterm'
import { api, type PaneGeom, type ThemeDef } from '../app/api'
import { TermView } from '../terminal/TermView'

// 分隔把手：垂直缝（col-resize）调缝隙右侧 pane 的宽度，水平缝调下侧 pane 的高度
interface Grip {
  key: string
  vertical: boolean
  paneId: string // 被调整的目标 pane（缝隙右侧/下侧）
  x: number
  y: number
  w: number
  h: number
}

interface Props {
  language: string
  tabId: string
  // 标签显隐（display 控制；隐藏时内部 pane 全部 0 尺寸，TermView 的 fit 守卫拦住）
  visible: boolean
  // 权威 pane 几何（term:panes 推送；未到达前兜底渲染单 pane 满铺）
  panes: PaneGeom[]
  activePaneId: string
  fontFamily: string
  fontSize: number
  // 回滚行数（settings.scrollbackLines）：透传给 TermView 作 xterm scrollback
  scrollback: number
  scheme: ThemeDef
  gpuPanes: Set<string>
  gpuOnDemand: boolean
  osc52: boolean
  onTitle: (id: string, title: string) => void
  onTerminal: (id: string, t: Terminal | null) => void
  onContextMenu: (x: number, y: number) => void
  onInput: (id: string, data: string) => void
  onFileLink: (id: string, text: string) => void
  onPasteText: (id: string, text: string) => void
  // 点击 pane（App 更新 activePanes 并同步 tmux 侧 active）
  onPaneFocus: (id: string) => void
  names: Record<string, string>
  onDetach: (id: string) => void
  onMerge: (tab: string, pane: string) => void
  onSwap: (from: string, to: string) => void
}

export const PaneLayout = memo(function PaneLayout({
  tabId,
  visible,
  panes,
  activePaneId,
  fontFamily,
  fontSize,
  scrollback,
  scheme,
  gpuPanes,
  gpuOnDemand,
  osc52,
  onTitle,
  onTerminal,
  onContextMenu,
  onInput,
  onFileLink,
  onPasteText,
  onPaneFocus,
  names, onDetach, onMerge, onSwap
}: Props) {
  const { hint } = useShortcutHints()
  const hostRef = useRef<HTMLDivElement>(null)
  const [moving, setMoving] = useState('')
  const [target, setTarget] = useState('')
  const cancelSwap = () => { setMoving(''); setTarget('') }
  const dropTarget = (ev: React.PointerEvent) => {
    const box = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('.pane-box')
    if (!box || !hostRef.current?.contains(box) || box.dataset.paneId === moving) return ''
    return box.dataset.paneId ?? ''
  }
  useEffect(() => {
    if (!moving) return
    if (!visible || !panes.some((p) => p.id === moving) || panes.some((p) => p.zoomed)) {
      cancelSwap()
      return
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      cancelSwap()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancelSwap)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancelSwap)
    }
  }, [moving, panes, visible])
  // cell 尺寸估算（TermView fit 后的容器像素 ÷ cols）：布局像素换算与 window
  // 总尺寸上报的公共基准；字体变化时经 metrics 自然刷新。同一终端字体下所有
  // pane 的 cell 一致，任一 pane 的上报都更新它
  const [cell, setCell] = useState<{
    w: number; h: number
    cw: number; ch: number
    cols: number; rows: number
  } | null>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  // 上次上报给 tmux 的 window 总尺寸：目标不变不重报（floor 的天然滞回之外，
  // 再挡住 cell 估算微抖）
  const reportedRef = useRef<{ cols: number; rows: number } | null>(null)
  const panesRef = useRef(panes)
  panesRef.current = panes

  // 容器尺寸（布局换算与 window 总尺寸上报的输入）
  useEffect(() => {
    const el = hostRef.current
    if (!el || !visible) return
    const measure = () => {
      const w = el.clientWidth
      const h = el.clientHeight
      if (w && h) setSize((old) => old.w === w && old.h === h ? old : { w, h })
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    measure()
    window.addEventListener('resize', measure)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [visible])

  // window 总尺寸上报：渲染层在此扮演 tmux client（唯一 resize-window 通路；
  // pane 几何全部听 server 的 %layout-change 推送）。cell/容器尺寸任一就绪
  // 变化都重算一次目标（防抖合并交给后端 resize 的 120ms 定时器）
  useEffect(() => {
    if (!visible || !cell || size.w <= 0 || size.h <= 0) return
    // 满宽或满高时直接使用 FitAddon 的实测值。按上次格宽推算会把滚动条留白
    // 也按比例缩放，导致小窗口中的 tmux 比 xterm 多一列。
    const cols = size.w === cell.cw ? cell.cols : Math.floor(size.w / cell.w)
    const rows = size.h === cell.ch ? cell.rows : Math.floor(size.h / cell.h)
    if (cols <= 0 || rows <= 0) return
    const prev = reportedRef.current
    if (prev && prev.cols === cols && prev.rows === rows) return
    reportedRef.current = { cols, rows }
    api.resize(tabId, cols, rows)
  }, [cell, size, tabId, visible])

  // 单窗格和放大窗格跟随容器，保留每次实测网格。分屏仍需过滤取整抖动，
  // 避免单个窗格的尺寸变化与 tmux resize-window 回推互相追逐。
  const handleMetrics = (id: string, cols: number, rows: number, cw: number, ch: number) => {
    if (cols > 0 && rows > 0 && cw > 0 && ch > 0) {
      const w = cw / cols
      const h = ch / rows
      const full = panesRef.current.length <= 1 || panesRef.current.some((p) => p.id === id && p.zoomed)
      setCell((prev) => {
        if (prev && prev.cw === cw && prev.ch === ch && prev.cols === cols && prev.rows === rows) return prev
        if (!prev || full || Math.abs(prev.w - w) / prev.w > 0.02 || Math.abs(prev.h - h) / prev.h > 0.02) {
          return { w, h, cw, ch, cols, rows }
        }
        return prev
      })
    }
  }

  // 布局换算：cell 已知用 cell 乘法（resize 回推后像素稳定），右/下边缘 pane
  // 对齐容器边界吃掉累计余量；未知（挂载首帧）按几何比例兜底
  const layout = useMemo(() => {
    const list: PaneGeom[] = panes.length
      ? panes
      : [{ id: tabId, x: 0, y: 0, cols: 0, rows: 0 }]
    if (list.length === 1 && (!cell || !size.w || !size.h || !list[0]!.cols)) {
      // 权威几何/cell 未就绪：单 pane 百分比满铺（fit 照常工作并驱动 cell 就绪）
      return {
        pct: true as const,
        boxes: [{ id: list[0]!.id }],
        rects: null as null | Map<string, { left: number; top: number; width: number; height: number }>,
        grips: [] as Grip[],
        zoomedId: null as string | null
      }
    }
    // 窗格放大态：被放大 pane 满铺整个容器（百分比，不经 cell 换算——tmux 侧
    // 它就是 window 总尺寸，与我们上报的容器尺寸同源）；其余 pane 保留挂载但
    // 隐藏（卸载会销毁 xterm 实例丢 buffer，退出放大要还原），fit 守卫拦住隐藏
    // 期间的拟合。把手不出现（无可见缝隙）
    const zm = list.find((p) => p.zoomed)
    if (zm) {
      const rects = new Map<string, { left: number; top: number; width: number; height: number }>()
      for (const p of list) {
        rects.set(
          p.id,
          p.id === zm.id ? { left: 0, top: 0, width: size.w, height: size.h } : { left: 0, top: 0, width: 0, height: 0 }
        )
      }
      return { pct: false as const, boxes: list, rects, grips: [] as Grip[], zoomedId: zm.id }
    }
    const W = Math.max(...list.map((p) => p.x + p.cols))
    const H = Math.max(...list.map((p) => p.y + p.rows))
    const rects = new Map<string, { left: number; top: number; width: number; height: number }>()
    for (const p of list) {
      let left: number
      let top: number
      let width: number
      let height: number
      if (cell && size.w && size.h) {
        left = Math.round(p.x * cell.w)
        top = Math.round(p.y * cell.h)
        width = (p.x + p.cols >= W ? size.w : Math.round((p.x + p.cols) * cell.w)) - left
        height = (p.y + p.rows >= H ? size.h : Math.round((p.y + p.rows) * cell.h)) - top
      } else {
        left = Math.round((p.x / W) * size.w)
        top = Math.round((p.y / H) * size.h)
        width = Math.round(((p.x + p.cols) / W) * size.w) - left
        height = Math.round(((p.y + p.rows) / H) * size.h) - top
      }
      rects.set(p.id, { left, top, width: Math.max(0, width), height: Math.max(0, height) })
    }
    // 把手推导：pane 左侧有 1-cell 缝（存在左邻 q.x+q.cols+1 === p.x）→ 垂直
    // 把手，拖动调整 p 自身宽度；上侧同理。把手段取 p 自己的行/列区间（tmux
    // 布局里与邻接缝至少覆盖 p 的区间，视觉总是合理）
    const grips: Grip[] = []
    if (cell && size.w && size.h) {
      for (const p of list) {
        const r = rects.get(p.id)!
        if (p.x > 0 && list.some((q) => q.x + q.cols + 1 === p.x)) {
          grips.push({
            key: `v:${p.id}`,
            vertical: true,
            paneId: p.id,
            x: Math.round((p.x - 1) * cell.w),
            y: r.top,
            w: Math.max(4, Math.round(cell.w)),
            h: r.height
          })
        }
        if (p.y > 0 && list.some((q) => q.y + q.rows + 1 === p.y)) {
          grips.push({
            key: `h:${p.id}`,
            vertical: false,
            paneId: p.id,
            x: r.left,
            y: Math.round((p.y - 1) * cell.h),
            w: r.width,
            h: Math.max(4, Math.round(cell.h))
          })
        }
      }
    }
    return { pct: false as const, boxes: list, rects, grips, zoomedId: null as string | null }
  }, [panes, cell, size, tabId])

  // 仅移动当前分隔线，保留邻居内部嵌套。tmux 处理最小宽高约束。
  const equalize = (grip: Grip) => {
    const p = panesRef.current.find((item) => item.id === grip.paneId)
    if (!p) return
    const v = grip.vertical
    const q = panesRef.current.find((n) => v
      ? n.x + n.cols + 1 === p.x && n.y < p.y + p.rows && p.y < n.y + n.rows
      : n.y + n.rows + 1 === p.y && n.x < p.x + p.cols && p.x < n.x + n.cols)
    if (q) api.resizePane(p.id, v ? Math.floor((p.cols + q.cols) / 2) : p.cols,
      v ? p.rows : Math.floor((p.rows + q.rows) / 2))
  }

  return (
    <div
      className="tab-view"
      style={{ display: visible ? 'block' : 'none' }}
      data-tab-id={tabId}
      ref={hostRef}
      onDragOverCapture={(e) => {
        if (e.dataTransfer.types.includes('application/x-term-manager-tab')) {
          e.preventDefault()
          e.stopPropagation()
          e.dataTransfer.dropEffect = 'move'
        }
      }}
      onDropCapture={(e) => {
        const source = e.dataTransfer.getData('application/x-term-manager-tab')
        if (!source) return
        e.preventDefault()
        e.stopPropagation()
        const box = (e.target as HTMLElement).closest<HTMLElement>('.pane-box')
        if (source !== tabId && box) onMerge(source, box.dataset.paneId ?? activePaneId)
      }}
      onPointerMoveCapture={moving ? (e) => setTarget(dropTarget(e)) : undefined}
      onPointerUpCapture={moving ? (e) => {
        const to = dropTarget(e)
        cancelSwap()
        if (!e.isPrimary || e.button !== 0) return
        if (to) onSwap(moving, to)
        else if (document.elementFromPoint(e.clientX, e.clientY)?.closest('.tabbar,.sidebar')) onDetach(moving)
      } : undefined}
    >
      {layout.pct
        ? layout.boxes.map((b) => (
            <div key={b.id} className="pane-box pct">
              <TermView
                termId={b.id}
                layoutSize={visible ? 'full' : ''}
                fontFamily={fontFamily}
                fontSize={fontSize}
                scrollback={scrollback}
                scheme={scheme}
                gpu={gpuPanes.has(b.id)}
                osc52={osc52}
                onTitle={(t) => onTitle(b.id, t)}
                onTerminal={onTerminal}
                gpuOnDemand={gpuOnDemand}
                onMetrics={handleMetrics}
                onContextMenu={onContextMenu}
                onInput={(d) => onInput(b.id, d)}
                onFileLink={onFileLink}
                onPasteText={onPasteText}
              />
            </div>
          ))
        : layout.boxes.map((p) => {
            const r = layout.rects!.get(p.id)!
            return (
              <div
                key={p.id}
                // 活跃边框只在多 pane 时点亮（单 pane 全幅边框是噪音）；zoom 态
                // 下被放大 pane 恒为活跃 pane，满幅边框正好充当「在放大中」的提示
                className={`pane-box${p.id === activePaneId && layout.boxes.length > 1 ? ' active' : ''}`}
                // zoom 态：非被放大的 pane 隐藏保活（见 layout 注释）
                style={{
                  display: layout.zoomedId && p.id !== layout.zoomedId ? 'none' : undefined,
                  left: r.left,
                  top: r.top,
                  width: r.width,
                  height: r.height
                }}
                data-pane-id={p.id}
                data-swap-target={target === p.id || undefined}
                data-zoomed={p.zoomed ? '1' : undefined}
                onMouseDown={() => onPaneFocus(p.id)}
              >
                <TermView
                  termId={p.id}
                  layoutSize={visible && (!layout.zoomedId || p.zoomed) ? `${r.width}x${r.height}` : ''}
                  fontFamily={fontFamily}
                  fontSize={fontSize}
                  scrollback={scrollback}
                  scheme={scheme}
                  gpu={gpuPanes.has(p.id)}
                  osc52={osc52}
                  onTitle={(t) => onTitle(p.id, t)}
                  onTerminal={onTerminal}
                  gpuOnDemand={gpuOnDemand}
                  onMetrics={handleMetrics}
                  onContextMenu={onContextMenu}
                  onInput={(d) => onInput(p.id, d)}
                  onFileLink={onFileLink}
                  onPasteText={onPasteText}
                />
                {(names[p.id] || p.readOnly) && <button className="pane-caption" title={tr('双击放大或还原')}
                  onDoubleClick={() => { if (panes.length > 1) api.zoomPane(p.id) }}>
                  {p.readOnly ? tr('只读 · ') : ''}{names[p.id] || tr('当前窗格')}</button>}
                {!layout.zoomedId && layout.boxes.length > 1 && (
                  <button className="pane-swap" tabIndex={-1} title={tr('拖到另一个窗格交换位置，拖到标签栏拆出，Esc 取消')}
                    aria-label={tr('拖动交换窗格')} data-moving={moving === p.id || undefined}
                    onMouseDown={(e) => e.stopPropagation()}
                    onPointerDown={(e) => {
                      if (e.button !== 0 || !e.isPrimary) return
                      e.preventDefault()
                      e.stopPropagation()
                      e.currentTarget.setPointerCapture(e.pointerId)
                      setMoving(p.id)
                    }}
                    onLostPointerCapture={cancelSwap} onPointerCancel={cancelSwap}>⠿</button>
                )}
                {/* 放大指示徽标：zoom 满铺时 pane 边框被 xterm 画布盖住（分屏态
                    靠 pane 间缝隙露出活跃边框，满铺时三边无缝），需要一个明确的
                    「在放大中」提示与退出方式 */}
                {p.zoomed && (
                  <button className="pane-zoom-badge" onMouseDown={(e) => { e.preventDefault(); e.stopPropagation() }}
                    onClick={() => api.zoomPane(p.id)}>{tr('退出放大')}{hint('zoom') && ' · ' + hint('zoom')}</button>
                )}
              </div>
            )
          })}
      {moving && <div className="pane-move-hint" role="status">
        {target ? tr('松开交换窗格 · Esc 取消') : tr('拖到另一个窗格交换位置，拖到标签栏拆出，Esc 取消')}
      </div>}
      {visible && cell && layout.grips.map((g) => (
        <GripHandle key={g.key} grip={g} cell={cell} pane={panes.find(p => p.id === g.paneId)!}
          equalize={() => equalize(g)} returnFocus={() =>
            hostRef.current?.querySelector<HTMLElement>('.pane-box.active .xterm-helper-textarea')?.focus()} />
      ))}
    </div>
  )
})

// Keep transient pointer updates local. Only commit on release, using the same
// geometry that generated the preview. A layout change invalidates the drag.
function GripHandle({ grip, pane, cell, equalize, returnFocus }: {
  grip: Grip
  pane: PaneGeom
  cell: { w: number; h: number }
  equalize: () => void
  returnFocus: () => void
}) {
  const { vertical, x, y, w, h } = grip
  const { cols, rows, id } = pane
  const start = useRef<{ pointer: number; at: number } | null>(null)
  const [delta, setDelta] = useState<number | null>(null)
  const dragging = delta !== null
  const unit = vertical ? cell.w : cell.h
  const extent = vertical ? cols : rows
  const limit = vertical ? pane.x : pane.y
  const clamp = (d: number) => Math.min(extent - 1, Math.max(2 - limit, d))
  const position = (e: React.PointerEvent | PointerEvent) => vertical ? e.clientX : e.clientY
  const commit = (d: number) => {
    if (d) api.resizePane(id, vertical ? cols - d : cols, vertical ? rows : rows - d)
  }
  const unlisten = useRef<() => void>()
  const cancel = () => {
    unlisten.current?.()
    unlisten.current = undefined
    start.current = null
    setDelta(null)
  }
  useEffect(() => {
    cancel()
    return () => unlisten.current?.()
  }, [x, y, w, h, cols, rows, unit])
  useEffect(() => {
    if (!dragging) return
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      cancel()
    }
    window.addEventListener('keydown', escape, true)
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      window.removeEventListener('keydown', escape, true)
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [dragging])
  const axis = vertical ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
  const offset = (delta ?? 0) * unit
  return <>
    <div className={vertical ? 'pane-grip v' : 'pane-grip h'}
      style={{ left: x, top: y, width: w, height: h }}
      role="separator" tabIndex={0} aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-label={vertical ? tr('调整右侧窗格宽度') : tr('调整下方窗格高度')}
      aria-valuemin={1} aria-valuemax={extent + limit - 2} aria-valuenow={extent - (delta ?? 0)}
      data-grip={vertical ? 'v' : 'h'} data-target={id}
      title={tr('方向键调整，Shift 加速，双击或 Enter 均分，Esc 取消')}
      onKeyDown={e => {
        if (e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing || dragging) return
        if (e.key === 'Escape') returnFocus()
        else if (e.key === 'Enter') equalize()
        else if (axis.includes(e.key)) commit(clamp((axis.indexOf(e.key) ? 1 : -1) * (e.shiftKey ? 5 : 1)))
        else return
        e.preventDefault()
        e.stopPropagation()
      }}
      onDoubleClick={equalize}
      onPointerDown={e => {
        if (e.button !== 0 || !e.isPrimary || start.current) return
        e.preventDefault()
        e.stopPropagation()
        e.currentTarget.setPointerCapture(e.pointerId)
        start.current = { pointer: e.pointerId, at: position(e) }
        setDelta(0)
        // Electron injected input can cross a seam without delivering the
        // captured events to this element. Match the initiating pointer only.
        const move = (event: PointerEvent) => {
          if (start.current?.pointer === event.pointerId)
            setDelta(clamp(Math.round((position(event) - start.current.at) / unit)))
        }
        const finish = (event: PointerEvent) => {
          if (start.current?.pointer !== event.pointerId) return
          const d = clamp(Math.round((position(event) - start.current.at) / unit))
          cancel()
          if (event.type === 'pointerup') commit(d)
        }
        window.addEventListener('pointermove', move, true)
        window.addEventListener('pointerup', finish, true)
        window.addEventListener('pointercancel', finish, true)
        unlisten.current = () => {
          window.removeEventListener('pointermove', move, true)
          window.removeEventListener('pointerup', finish, true)
          window.removeEventListener('pointercancel', finish, true)
        }
      }}
    />
    {dragging && <div className={vertical ? 'pane-dragline v' : 'pane-dragline h'}
      style={vertical ? { left: x + w / 2 + offset, top: y, height: h } : { left: x, top: y + h / 2 + offset, width: w }}>
      <span style={vertical ? { left: 0, top: '50%', transform: extent - delta > 9 ? 'translate(8px,-50%)' : 'translate(calc(-100% - 8px),-50%)' }
        : { left: '50%', top: 0, transform: extent - delta > 2 ? 'translate(-50%,8px)' : 'translate(-50%,calc(-100% - 8px))' }}>
        {vertical ? cols - delta : cols} × {vertical ? rows : rows - delta}
      </span>
    </div>}
  </>
}
