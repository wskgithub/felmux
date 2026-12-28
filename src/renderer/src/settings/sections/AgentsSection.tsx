import type { CustomAgent as StoredAgent } from '../../../../shared/types'
import { tr } from '../../../../shared/i18n'
import { useEffect, useState } from 'react'
import { api, type AgentEntry, type AppSettings } from '../../app/api'
import { BotIcon } from '../../ui/ContextMenu'

import { AGENT_NAME_MAX, CUSTOM_AGENTS_MAX, validAgentArgs } from '../../../../shared/validation/agents'
import { Glyph, Group, SettingsSwitch, Note, toggleInput } from '../SettingsControls'
interface CustomDraft {
  id: string
  name: string
  cmd: string
}
const validStored = (d: CustomDraft): StoredAgent | null => {
  const name = d.name.trim()
  const argv = d.cmd.trim().split(/\s+/).filter(Boolean)
  if (!name || name.length > AGENT_NAME_MAX) return null
  if (!validAgentArgs(argv)) return null
  return { id: d.id, name, argv }
}
// 编辑中的无效行保留最后一次有效值。只有显式删除才会移除该 id。
const storedOfDrafts = (ds: CustomDraft[], saved: StoredAgent[]): StoredAgent[] =>
  ds.flatMap((d) => validStored(d) ?? saved.find((c) => c.id === d.id) ?? [])
const sameStored = (a: StoredAgent[], b: StoredAgent[]): boolean =>
  a.length === b.length &&
  a.every((x, i) => x.id === b[i]?.id && x.name === b[i]?.name && x.argv.join(' ') === b[i]?.argv.join(' '))

// 用同一套线条和主题色区分工具，不加载外部品牌资源。
const agentGlyphs: Record<string, string> = {
  claude: 'M12 2v20M2 12h20M7 3.34l10 17.32M3.34 7l17.32 10M7 20.66L17 3.34M3.34 17L20.66 7',
  codex: 'M3 8l9-5 9 5v9l-9 5-9-5zM8 10l3 3-3 3m5 0h3',
  opencode: 'M4 4h16v16H4zM9 9h6v6H9z',
  codebuddy: 'M7 4h10a4 4 0 0 1 4 4v6a4 4 0 0 1-4 4h-5l-5 3v-3a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4M9 10v2m6-2v2',
  gemini: 'M12 2Q13 11 22 12Q13 13 12 22Q11 13 2 12Q11 11 12 2Z',
  qwen: 'M12 2l4.5 8h-9zM2 19l4.5-8 4.5 8zM13 19l4.5-8 4.5 8z',
  crush: 'M2 9l5-5h10l5 5-10 12zM2 9h20M7 4l5 17 5-17',
  iflow: 'M2 8q5-5 10 0t10 0M2 13q5-5 10 0t10 0M2 18q5-5 10 0t10 0',
  aider: 'M7 7l-5 5 5 5M17 7l5 5-5 5M15 3l-6 18'
}

function BuiltInAgents({
  hidden,
  onHiddenChange
}: {
  hidden: string[]
  onHiddenChange: (hidden: string[]) => void
}) {
  const [agents, setAgents] = useState<AgentEntry[] | 'loading' | 'error'>('loading')
  useEffect(() => {
    if (agents !== 'loading') return
    let alive = true
    void api.listAgents().then(
      (list) => {
        if (alive) setAgents(list.filter((a) => a.builtIn))
      },
      () => {
        if (alive) setAgents('error')
      }
    )
    return () => {
      alive = false
    }
  }, [agents])

  return (
    <Group
      title={
        <div className="agent-heading">
          {tr('内置 AI Agent')}
          <span role="status">
            {agents === 'loading'
              ? tr('正在检测…')
              : agents === 'error'
                ? tr('检测失败')
                : tr('{0} / {1} 可用', agents.filter((a) => a.available).length, agents.length)}
          </span>
          {agents === 'error' ? (
            <button className="agent-btn" onClick={() => setAgents('loading')}>
              {tr('重试')}
            </button>
          ) : (
            <span>{tr('菜单显示')}</span>
          )}
        </div>
      }
    >
      {Array.isArray(agents) &&
        agents.map((a) => {
          const state = a.available ? 'ready' : a.usedHint ? 'hint' : 'missing'
          return (
            <div className="agent-row" key={a.id} data-key={`agent-${a.id}`} data-state={state}>
              <span className="agent-glyph">
                {agentGlyphs[a.id] ? <Glyph path={agentGlyphs[a.id]} /> : BotIcon}
              </span>
              <span className="settings-name">{a.name}</span>
              <div className="agent-detail" id={`agent-detail-${a.id}`}>
                {a.resolvedPath ? (
                  // 只在左端省略，保留路径末尾的命令名和原文的复制顺序。
                  <div className="agent-path" dir="rtl" title={a.resolvedPath}>
                    <bdi dir="ltr">{a.resolvedPath}</bdi>
                  </div>
                ) : state === 'hint' ? (
                  tr('仅检测到配置目录')
                ) : (
                  <span aria-hidden="true">—</span>
                )}
              </div>
              <span className="agent-status" id={`agent-state-${a.id}`}>
                {state === 'ready' ? tr('可用') : state === 'hint' ? tr('缺少命令') : tr('未检测到')}
              </span>
              <SettingsSwitch
                label={tr('在「启动 AI Agent」菜单中显示 {0}', a.name)}
                describedBy={`agent-state-${a.id} agent-detail-${a.id}`}
                input={toggleInput(`agent-visible-${a.id}`, !hidden.includes(a.id), (visible) =>
                  onHiddenChange(visible ? hidden.filter((id) => id !== a.id) : [...hidden, a.id])
                )}
              />
            </div>
          )
        })}
      <div className="agent-help settings-note">
        <Glyph path="M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 11v5m0-9v.25" />
        {tr('打开终端右键菜单时自动检测。「启动 AI Agent」只显示已开启且可用的工具。')}
      </div>
    </Group>
  )
}

export function useAgentDrafts({ settings, onChange }: SectionProps) {
  // ── AI Agent 区块 ──
  // 自定义 agent 草稿（name/cmd 展示态，提交时按空格拆 argv）。settings 变更
  // 回填仅在「草稿的有效行与设置不一致」时发生——正在编辑（含暂时非法的行）
  // 不打断、不吞草稿
  const [customDrafts, setCustomDrafts] = useState<CustomDraft[]>([])
  useEffect(() => {
    setCustomDrafts((prev) => {
      if (sameStored(storedOfDrafts(prev, settings.customAgents), settings.customAgents)) return prev
      return settings.customAgents.map((c) => ({ id: c.id, name: c.name, cmd: c.argv.join(' ') }))
    })
  }, [settings.customAgents])
  const commitCustom = () => {
    const stored = storedOfDrafts(customDrafts, settings.customAgents)
    if (!sameStored(stored, settings.customAgents)) onChange({ customAgents: stored })
  }
  const newCustomId = () => `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const removeCustom = (i: number) => {
    const kept = customDrafts.filter((_, j) => j !== i)
    setCustomDrafts(kept)
    onChange({ customAgents: storedOfDrafts(kept, settings.customAgents) })
  }

  return { customDrafts, setCustomDrafts, commitCustom, newCustomId, removeCustom }
}

interface SectionProps {
  settings: AppSettings
  onChange(patch: Partial<AppSettings>): void
}

export function AgentsSection({
  settings,
  onChange,
  drafts
}: SectionProps & { drafts: ReturnType<typeof useAgentDrafts> }) {
  const { customDrafts, setCustomDrafts, commitCustom, newCustomId, removeCustom } = drafts

  return (
    <div className="settings-panel">
      <div className="settings-content">
        <BuiltInAgents
          hidden={settings.hiddenAgents}
          onHiddenChange={(hiddenAgents) => onChange({ hiddenAgents })}
        />
        <Group
          title={
            <div className="agent-heading">
              {tr('自定义 Agent')}
              <button
                className="agent-btn agent-add"
                disabled={customDrafts.length >= CUSTOM_AGENTS_MAX}
                aria-label={tr('添加自定义 Agent')}
                onClick={() => setCustomDrafts((ds) => [...ds, { id: newCustomId(), name: '', cmd: '' }])}
              >
                <Glyph path="M5 12h14M12 5v14" />
                {tr('添加')}
              </button>
            </div>
          }
        >
          {customDrafts.map((d, i) => (
            <div className="agent-custom-row" data-id={d.id} key={d.id}>
              <input
                className="agent-name-input"
                autoFocus={!d.name && !d.cmd}
                aria-label={tr('名称')}
                placeholder={tr('名称')}
                value={d.name}
                onChange={(e) =>
                  setCustomDrafts((ds) => ds.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))
                }
                onBlur={commitCustom}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.currentTarget.blur()
                  }
                }}
              />
              <input
                className="agent-cmd-input"
                aria-label={tr('命令及参数，空格分隔')}
                placeholder={tr('命令及参数，空格分隔')}
                value={d.cmd}
                onChange={(e) =>
                  setCustomDrafts((ds) => ds.map((x, j) => (j === i ? { ...x, cmd: e.target.value } : x)))
                }
                onBlur={commitCustom}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    e.currentTarget.blur()
                  }
                }}
              />
              <button className="agent-btn danger" title={tr('删除')} onClick={() => removeCustom(i)}>
                {tr('删除')}
              </button>
              {!validStored(d) && (d.name || d.cmd || settings.customAgents.some((a) => a.id === d.id)) && (
                <span className="agent-error" role="status">
                  {tr('名称或命令无效，修改尚未保存。')}
                </span>
              )}
            </div>
          ))}
          <Note>
            {tr('自定义工具会出现在终端和文件管理器的右键菜单中。')}
            {customDrafts.length > 0 && (
              <div>
                {tr(
                  '按 Enter 或移开焦点保存。命令和参数仅支持字母、数字和 _ . / = , : @ % + -，不支持引号。'
                )}
              </div>
            )}
          </Note>
        </Group>
      </div>
    </div>
  )
}
