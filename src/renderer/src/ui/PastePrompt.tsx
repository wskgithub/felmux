import { tr } from '../../../shared/i18n'
import type { Terminal } from '@xterm/xterm'
import { api } from '../app/api'

export interface Paste {
  source: string
  targets: string[]
  text: string
}

// 每个接收方的 bracketed paste 状态可能不同。直接给各 pane 写入一次，避免二次广播。
export function deliver(text: string, ids: string[], terms: Map<string, Terminal>) {
  const body = text.replace(/\r?\n/g, '\r')
  for (const id of ids) {
    const term = terms.get(id)
    if (!term) continue
    term.scrollToBottom()
    api.write(id, term.modes.bracketedPasteMode ? '\x1b[200~' + body + '\x1b[201~' : body)
  }
}

export function PastePrompt({ paste, names, finish }: {
  paste: Paste
  names: string[]
  finish: (targets: string[]) => void
}) {
  const { text, targets, source } = paste
  const trailing = /[\r\n]$/.test(text)
  let lines = trailing ? 0 : 1
  for (const _ of text.matchAll(/\r\n?|\n/g)) lines++
  return <div className="perm-overlay" role="dialog" aria-modal="true" data-dialog="paste" aria-labelledby="paste-heading"
    onMouseDown={(e) => { if (e.target === e.currentTarget) finish([]) }}
    onKeyDown={(e) => { e.stopPropagation(); if (!e.nativeEvent.isComposing && !e.repeat && e.key === 'Escape') finish([]) }}>
    <div className="perm-card session-card">
      <div className="perm-title" id="paste-heading">{tr('确认粘贴 · ')}{lines}{tr(' 行 · ')}{targets.length}{tr(' 个终端')}</div>
      <div className="perm-text paste-names">{names.map((name, i) =>
        <div key={targets[i]}>{targets[i] === source && <strong>{tr('当前　')}</strong>}<bdi>{name}</bdi></div>
      )}</div>
      <pre className="paste-preview" tabIndex={0} aria-label={tr('完整粘贴内容')}>{text.replace(/\r\n?/g, '\n')}</pre>
      {/[\r\n]/.test(text) && <p className="perm-text" role="alert">
        {trailing && <strong>{tr('末尾包含换行。 ')}</strong>}{tr('换行可能直接执行命令。')}</p>}
      <div className="perm-actions">
        <button autoFocus className="perm-btn" onClick={() => finish([])}>{tr('取消')}</button>
        {targets.length > 1 && <button className="perm-btn" onClick={() => finish([source])}>{tr('仅当前终端')}</button>}
        <button className="perm-btn primary" data-choice="paste" onClick={() => finish(targets)}>
          {targets.length > 1 ? tr('粘贴到全部') : tr('确认粘贴')}
        </button>
      </div>
    </div>
  </div>
}
