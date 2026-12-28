import { tr } from '../../../shared/i18n'
import type { SavedTab } from './workspaceData'

// 按 tmux 布局的叶子坐标绘图。旧布局没有几何信息时回退到目录列表。
export function WorkspacePreview({ tabs, excluded, toggle }: {
  tabs: SavedTab[]; excluded: Set<string>; toggle: (key: string) => void
}) {
  return <div className="layout-list">{tabs.map((t) => {
    const boxes = Array.from(t.layout.matchAll(/(\d+)x(\d+),(\d+),(\d+),\d+/g), (m) => m.slice(1).map(Number))
    const width = Math.max(1, ...boxes.map(([w, , x]) => w + x))
    const height = Math.max(1, ...boxes.map(([, h, , y]) => h + y))
    return <div key={t.tab.id} className="layout-line">
      <div className="layout-map" aria-hidden="true">{boxes.map(([w,h,x,y], i) =>
        <i key={i} data-off={excluded.has(t.tab.id + ':' + i)} style={{
          top: y * 100 / height + '%', left: x * 100 / width + '%',
          width: w * 100 / width + '%', height: h * 100 / height + '%'
        }}>{i+1}</i>)}</div>
      <div><button type="button" className="layout-title" onClick={() => toggle(t.tab.id)}>{t.tab.title}{tr(' · 整个标签')}</button>
        {t.directories.map((dir, i) => {
          const key = t.tab.id + ':' + i
          return <button key={key} type="button" data-select-pane aria-pressed={!excluded.has(key)}
            onClick={() => toggle(key)}>{excluded.has(key) ? '○' : '✓'} {i+1} · {t.captions?.[i]} {t.profiles?.[i] ?? t.tab.profileId} · {dir}</button>
        })}
      </div>
    </div>
  })}</div>
}

export function selection(tabs: SavedTab[], excluded: Set<string>) {
  return tabs.flatMap((t) => {
    const keep = t.directories.map((_, i) => i).filter((i) => !excluded.has(t.tab.id + ':' + i))
    if (!keep.length) return []
    if (keep.length === t.directories.length) return [t]
    return [{ ...t, directories: keep.map((i) => t.directories[i]),
      captions: keep.map((i) => t.captions?.[i] ?? ''), active: Math.max(0, keep.indexOf(t.active)),
      profiles: keep.map((i) => t.profiles?.[i] ?? t.tab.profileId), layout: '' }]
  })
}
