import { tr, type Message } from '../../../shared/i18n'
// Only a focused button can accept permissions. Terminal input never confirms a grant.
import { useCallback, useRef, useState } from 'react'
import type { PluginPermPrompt } from './pluginHost'

interface Props {
  prompt: PluginPermPrompt
  onDecide: (allow: boolean, choice: import('../../../shared/types').PluginChoice) => void
}

// fs 档位的展示文案：与 docs/plugins.md 的权限词汇说明同口径
export const terminalText: Record<string, Message> = {
  git: '读取当前仓库的 Git 状态、历史和代码差异',
  system: '读取系统资源使用情况',
  selection: '读取当前选中的终端文字',
  tasks: '订阅命令完成状态和耗时',
  tabs: '标签、当前目录与标签事件',
  input: '写入终端，可执行命令',
  output: '订阅终端输出，可能包含敏感内容',
  create: '新建终端并启动配置的程序'
}
const FS_SCOPE_TEXT: Record<string, Message> = {
  folder: '选择一个目录（仅读取该层文件名和文本，不含子目录）',
  pick: '每次只读取你选中的一个文本文件（不提供路径）',
  read: '读取文件系统（浏览目录、读取文件内容与图片预览）',
  write: '写入文件系统（新建/修改文件、重命名、移入回收站）'
}

export function PluginPermissionModal({ prompt, onDecide }: Props): JSX.Element {
  // 决策只允许一次：按钮点击后组件随即卸载，双击/回车连击由此兜底
  const [omit, setOmit] = useState<string[]>([])
  const [session, setSession] = useState(false)
  const total = prompt.terminal.length + prompt.fs.length + prompt.hosts.length
  const choice = (value: string, title: string) =>
    prompt.legacy ? (
      title
    ) : (
      <label>
        <input
          type="checkbox"
          data-scope={value}
          checked={!omit.includes(value)}
          onChange={(e) => setOmit(e.target.checked ? omit.filter((x) => x !== value) : [...omit, value])}
        />{' '}
        {title}
      </label>
    )
  const decided = useRef(false)
  const decide = useCallback(
    (allow: boolean) => {
      if (decided.current) return
      decided.current = true
      onDecide(allow, { omit: allow ? omit : [], session })
    },
    [onDecide, omit, session]
  )

  // F6 or a click enters the request. Never steal typing from a running shell.
  return (
    <div
      id="permission-request"
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229) return
        if (e.key === 'Escape' || (e.repeat && ['Enter', ' '].includes(e.key))) {
          e.stopPropagation()
          e.preventDefault()
          if (e.key === 'Escape' && !e.repeat) decide(false)
        }
      }}
      className="perm-overlay"
      role="dialog"
      aria-keyshortcuts="F6"
      aria-label={tr('插件权限请求')}
    >
      <div className="perm-card">
        <div className="perm-title">
          {tr('插件权限请求')} <kbd>F6</kbd>
        </div>
        <p className="perm-text">
          {prompt.builtin ? tr('内置') : tr('用户安装的')}
          {tr('插件「')}
          <strong>{prompt.builtin && prompt.id === 'files' ? tr('文件面板') : prompt.name}</strong>
          {prompt.terminal.length
            ? tr('」请求以下权限。拒绝后不会运行。')
            : tr('」请求以下权限。 拒绝后插件仍会加载，但无法使用这些能力。')}
        </p>
        <code>{prompt.id}</code>
        {prompt.legacy && (
          <p className="perm-text">{tr('旧版代码插件需要完整终端权限。请仅允许可信来源。')}</p>
        )}
        {!!prompt.terminal.length && (
          <ul className="perm-hosts" aria-label={tr('终端')}>
            {prompt.terminal.map((s) => (
              <li key={s} data-risk={['input', 'output', 'create'].includes(s) || undefined}>
                {choice(s, tr(terminalText[s]))}
              </li>
            ))}
          </ul>
        )}
        {prompt.fs.length > 0 && (
          <ul className="perm-hosts">
            {prompt.fs.map((s) => (
              <li key={s} data-risk={['read', 'write'].includes(s) || undefined}>
                {choice(s, FS_SCOPE_TEXT[s] ? tr(FS_SCOPE_TEXT[s]) : s)}
              </li>
            ))}
          </ul>
        )}
        {prompt.hosts.length > 0 && (
          <>
            <p className="perm-text">{tr('以及网络访问（仅限下列地址，其余地址仍被禁用）：')}</p>
            <ul className="perm-hosts">
              {prompt.hosts.map((h) => (
                <li key={h} data-risk>
                  <code>{choice(h, h)}</code>
                </li>
              ))}
            </ul>
          </>
        )}
        {!prompt.legacy && (
          <p className="permission-count" aria-live="polite">
            {tr('已选择 {0} / {1} 项权限', total - omit.length, total)}
          </p>
        )}
        <label className="permission-duration">
          <input
            data-key="session-only"
            type="checkbox"
            checked={session}
            onChange={(e) => setSession(e.target.checked)}
          />{' '}
          {tr('仅本次运行有效')}
        </label>
        <div className="perm-actions">
          <button className="perm-btn" data-key="perm-deny" onClick={() => decide(false)}>
            {tr('拒绝')}
          </button>
          <button className="perm-btn primary" data-key="perm-allow" onClick={() => decide(true)}>
            {omit.length ? tr('仅允许已选项') : tr('允许')}
          </button>
        </div>
      </div>
    </div>
  )
}
