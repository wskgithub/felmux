import type { PaneGeom } from '../app/api'
export function adjacentPane(panes: PaneGeom[], cur: PaneGeom, dir: 'left' | 'right' | 'up' | 'down') {
  let best: PaneGeom | undefined
  for (const p of panes) {
    if (p.id === cur.id) continue
    const overlapY = p.y < cur.y + cur.rows && p.y + p.rows > cur.y
    const overlapX = p.x < cur.x + cur.cols && p.x + p.cols > cur.x
    if (dir === 'left' && p.x + p.cols <= cur.x && overlapY) {
      if (!best || p.x > best.x) best = p
    } else if (dir === 'right' && p.x >= cur.x + cur.cols && overlapY) {
      if (!best || p.x < best.x) best = p
    } else if (dir === 'up' && p.y + p.rows <= cur.y && overlapX) {
      if (!best || p.y > best.y) best = p
    } else if (dir === 'down' && p.y >= cur.y + cur.rows && overlapX) {
      if (!best || p.y < best.y) best = p
    }
  }
  return best
}
