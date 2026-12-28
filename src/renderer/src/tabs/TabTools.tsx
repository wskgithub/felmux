import { tr } from '../../../shared/i18n'
import type { TermInfo } from '../app/api'
import { useShortcutHints } from '../commands/useShortcuts'

export function TabSearch({ count }: { count: number }) {
  const { open, title } = useShortcutHints()
  return (
    <button
      className="tab-search"
      aria-label={tr('搜索标签和最近关闭')}
      title={title(tr('搜索标签和最近关闭'), 'tabs')}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => open('tabs')}
    >
      <svg
        aria-hidden="true"
        width="15"
        height="15"
        viewBox="0 0 20 20"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
      >
        <circle cx="8.5" cy="8.5" r="5.8" />
        <path d="m13 13 4.5 4.5" strokeLinecap="round" />
      </svg>
      {count}
    </button>
  )
}

// Same name and disambiguation in both views. Keep the full title for rename.
export function tabLabels(tabs: TermInfo[], directories: Record<string, string>) {
  const counts = new Map<string, number>()
  for (const t of tabs) counts.set(t.title, (counts.get(t.title) ?? 0) + 1)
  return tabs.map(({ id, title }, i) => {
    if (counts.get(title) === 1) return title
    const folder = directories[id]?.split('/').at(-1)
    return [i + 1, folder, title].filter(Boolean).join(' · ')
  })
}
