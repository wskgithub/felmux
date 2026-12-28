import { tr } from '../../../shared/i18n'
import { findSettings, type SettingHit } from '../../../shared/settingIndex'
import {
  BotIcon,
  BroadcastIcon,
  FolderIcon,
  FolderPlusIcon,
  GearIcon,
  MaximizeIcon,
  PackageIcon,
  PaletteIcon,
  PencilIcon,
  PinIcon,
  SidebarIcon,
  SplitHIcon,
  SplitVIcon,
  TerminalIcon,
  XIcon
} from '../ui/ContextMenu'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { filterCommands, type PaletteCommand, type PaletteEntry } from './palette'

const icons = new Map<string, React.ReactNode>([
  ['rename', PencilIcon],
  ['pin', PinIcon],
  ['close', XIcon],
  ['close-pane', XIcon],
  ['new-tab', TerminalIcon],
  ['switch', TerminalIcon],
  ['split-h', SplitHIcon],
  ['split-v', SplitVIcon],
  ['zoom-pane', MaximizeIcon],
  ['sidebar', <SidebarIcon />],
  ['files-panel', <FolderIcon />],
  ['group-new', FolderPlusIcon],
  ['group-broadcast', BroadcastIcon],
  ['theme', PaletteIcon],
  ['plugin-center', PackageIcon],
  ['settings', <GearIcon />],
  ['setting', <GearIcon />]
])

type Result = PaletteEntry & { icon?: React.ReactNode }
const sections: Partial<Record<SettingHit['page'], React.ReactNode>> = {
  appearance: PaletteIcon,
  terminal: TerminalIcon,
  agents: BotIcon,
  plugins: PackageIcon
}

interface Props {
  commands: PaletteCommand[]
  /** 二段改名的预填值（当前活跃标签标题） */
  activeTitle: string
  onSetting: (hit: SettingHit) => void
  onClose: () => void
  onRename: (title: string) => void
}

const firstSelectable = (list: PaletteEntry[]): number => {
  const i = list.findIndex((e) => !e.cmd.disabled)
  return i < 0 ? 0 : i
}

/** 命中字符高亮：把 label 按命中下标拆成普通片段与 <b class="hl"> 片段 */
function highlight(label: string, hits: number[]): React.ReactNode {
  if (!hits.length) return label
  const set = new Set(hits)
  const out: React.ReactNode[] = []
  let buf = ''
  for (let i = 0; i < label.length; i++) {
    if (set.has(i)) {
      if (buf) {
        out.push(buf)
        buf = ''
      }
      out.push(
        <b key={i} className="hl">
          {label[i]}
        </b>
      )
    } else {
      buf += label[i]
    }
  }
  if (buf) out.push(buf)
  return out
}

/**
 * 命令面板（Ctrl+Shift+P）：VS Code 风格顶部居中浮层，portal 到 body 盖过
 * 全部内容。↑↓ 键盘导航跳过置灰项、Enter 执行、Esc 关闭（改名模式先返回命令
 * 模式）、点击外部关闭。执行命令前由 App 归还焦点，以便新操作能接管焦点。
 * 「重命名当前标签」不直接执行：面板切换到二段改名模式，Enter 提交新名。
 */
export function CommandPalette({ commands, activeTitle, onSetting, onClose, onRename }: Props) {
  const rootRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [sel, setSel] = useState(0)
  const [mode, setMode] = useState<'cmd' | 'rename'>('cmd')
  const [renameDraft, setRenameDraft] = useState('')

  const settings = /^[?？]/.test(query)
  const filtered = useMemo<Result[]>(() => {
    if (!settings) return filterCommands(commands, query)
    return findSettings(query.slice(1), true).map((hit) => ({
      cmd: {
        key: 'setting:' + (hit.target ?? hit.page),
        label: tr(hit.label),
        hint: hit.target,
        action: () => onSetting(hit)
      },
      icon: sections[hit.page],
      score: 0,
      hits: []
    }))
  }, [commands, query, settings, onSetting])
  const cur = filtered[sel] && !filtered[sel].cmd.disabled ? sel : firstSelectable(filtered)
  const selected = filtered[cur]?.cmd.disabled ? undefined : filtered[cur]
  const changeQuery = (q: string) => {
    setQuery(q)
    setSel(0)
  }

  useLayoutEffect(() => {
    if (mode === 'cmd') document.getElementById('palette-option-' + cur)?.scrollIntoView({ block: 'nearest' })
  }, [cur, query, mode])

  // 挂载与模式切换都把焦点收进输入框（改名模式全选便于直接覆盖）
  useEffect(() => {
    const el = inputRef.current
    if (!el) return
    el.focus()
    if (mode === 'rename') el.select()
  }, [mode])

  // 关闭通路（mount 一次，回调经 ref 取最新闭包——同 TermView cycleTabRef 模式）：
  // Esc 走 window 捕获层，焦点不在输入框（如刚点过滚动条）也能关；改名模式的
  // Esc 是「返回命令模式」而非关闭。pointerdown 点面板外部关闭（同 ContextMenu）
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const modeRef = useRef(mode)
  modeRef.current = mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== 'Escape') return
      e.preventDefault()
      e.stopPropagation()
      if (modeRef.current === 'rename') {
        setMode('cmd')
        changeQuery('')
      } else {
        onCloseRef.current()
      }
    }
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) onCloseRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      window.removeEventListener('pointerdown', onPointerDown, true)
    }
  }, [])

  const run = (entry: PaletteEntry | undefined) => {
    if (!entry || entry.cmd.disabled) return
    if (entry.cmd.mode === 'rename') {
      setMode('rename')
      setRenameDraft(activeTitle)
      return
    }
    onClose()
    entry.cmd.action?.()
  }

  const onInputKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Tab') {
      e.preventDefault()
      rootRef.current?.querySelector('button')?.focus()
    }
    if (mode === 'rename') {
      if (e.key === 'Enter') {
        e.preventDefault()
        if (renameDraft.trim()) onRename(renameDraft)
        onClose()
      }
      return
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const dir = e.key === 'ArrowDown' ? 1 : -1
      setSel(() => {
        const n = filtered.length
        if (!n) return cur
        for (let step = 1; step <= n; step++) {
          const idx = (cur + dir * step + n) % n
          if (!filtered[idx]!.cmd.disabled) return idx
        }
        return cur
      })
    } else if (e.key === 'Enter') {
      e.preventDefault()
      run(filtered[cur])
    }
  }

  return createPortal(
    <div ref={rootRef} className="palette" role="dialog" aria-label={tr('命令面板')}>
      {mode === 'rename' && <div className="palette-mode">{tr('重命名标签 · Esc 返回')}</div>}
      <div className="palette-search">
        <span className="palette-prompt" aria-hidden="true">
          {settings ? <GearIcon /> : '❯'}
        </span>
        <input
          ref={inputRef}
          role={mode === 'cmd' ? 'combobox' : undefined}
          aria-label={settings ? tr('查找设置') : tr('命令面板')}
          aria-autocomplete={mode === 'cmd' ? 'list' : undefined}
          aria-expanded={mode === 'cmd' ? !!filtered.length : undefined}
          aria-controls={mode === 'cmd' && filtered.length ? 'palette-results' : undefined}
          aria-activedescendant={mode === 'cmd' && selected ? 'palette-option-' + cur : undefined}
          className="palette-input"
          spellCheck={false}
          placeholder={mode === 'rename' ? tr('输入新的标签名，Enter 提交') : tr('输入命令，或用 ? 查找设置')}
          value={mode === 'rename' ? renameDraft : query}
          onChange={(e) => (mode === 'rename' ? setRenameDraft(e.target.value) : changeQuery(e.target.value))}
          onKeyDown={onInputKey}
        />
        {mode === 'cmd' && (
          <span className="palette-count" role="status">
            {tr('{0} 个结果', filtered.length)}
          </span>
        )}
      </div>
      {mode === 'cmd' &&
        (filtered.length ? (
          <div id="palette-results" className="palette-list" role="listbox">
            {filtered.map((entry, i) => {
              const c = entry.cmd
              return (
                <div
                  key={c.key}
                  data-key={c.key}
                  id={'palette-option-' + i}
                  role="option"
                  aria-selected={entry === selected}
                  aria-disabled={!!c.disabled}
                  className={
                    'palette-item' +
                    (entry === selected ? ' active' : '') +
                    (c.disabled ? ' disabled' : '') +
                    (c.danger ? ' danger' : '')
                  }
                  onMouseMove={() => !c.disabled && cur !== i && setSel(i)}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => run(entry)}
                >
                  <span aria-hidden="true" className="pal-mark">
                    {c.color ? (
                      <span className="dot" style={{ background: c.color }} />
                    ) : (
                      (entry.icon ?? icons.get(c.key.split(':')[0]) ?? (c.danger ? '!' : '›'))
                    )}
                  </span>
                  <span className="pal-label">{highlight(c.label, entry.hits)}</span>
                  {c.hint && <span className="pal-hint">{c.hint}</span>}
                </div>
              )
            })}
          </div>
        ) : (
          <div className="palette-empty">{settings ? tr('没有匹配的设置') : tr('没有匹配的命令')}</div>
        ))}
      {mode === 'cmd' && (
        <div className="palette-help">
          <kbd>↑↓</kbd>
          {tr('选择')}
          <kbd>Enter</kbd>
          {settings ? tr('定位') : tr('执行')}
          <kbd>Esc</kbd>
          {tr('关闭')}
          {!settings && (
            <button
              onMouseDown={(e) => e.preventDefault()}
              onKeyDown={(e) => {
                if (e.key === 'Tab') {
                  e.preventDefault()
                  inputRef.current?.focus()
                }
              }}
              onClick={() => {
                changeQuery('?')
                inputRef.current?.focus()
              }}
            >
              <kbd>?</kbd>
              {tr('查找设置')}
            </button>
          )}
        </div>
      )}
    </div>,
    document.body
  )
}
