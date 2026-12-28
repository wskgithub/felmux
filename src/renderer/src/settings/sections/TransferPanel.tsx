import { useEffect, useRef, useState } from 'react'
import { findSettings } from '../../../../shared/settingIndex'
import { tr } from '../../../../shared/i18n'
import type { RecoveryState } from '../../../../shared/contracts/settings'
import { maxTransfer } from '../../../../shared/validation/transfer'
import { api, type AppSettings, type ThemeDef, type PluginInfo } from '../../app/api'
import { Group } from '../SettingsControls'
import { applyPlan, makeExport, planTransfer, undoTemplates, type Plan } from '../transfer'

export interface TransferProps {
  settings: AppSettings
  themes: ThemeDef[]
  plugins: PluginInfo[]
  save: (patch: Partial<AppSettings>) => Promise<void>
  blocked: boolean
}
export function download(raw: string, name: string) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([raw], { type: 'application/json' }))
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 5000)
}

function label(key: keyof AppSettings) {
  const match = findSettings('', true).find((item) => item.target === key)
  if (match) return tr(match.label)
  switch (key) {
    case 'customAgents':
      return tr('自定义 Agent')
    case 'hiddenAgents':
      return tr('隐藏的 Agent')
    case 'connections':
      return tr('SSH 连接')
    case 'importedThemes':
      return tr('导入的配色')
    case 'profileShortcuts':
      return tr('按配置划分的快捷键')
    case 'shortcuts':
      return tr('快捷键')
    default:
      return key
  }
}
function summarize(value: unknown) {
  if (typeof value === 'boolean') return value ? tr('已启用') : tr('已禁用')
  if (typeof value === 'number') return String(value)
  if (value === 'dark') return tr('深色')
  if (value === 'light') return tr('浅色')
  if (value === 'system') return tr('跟随系统')
  if (value && typeof value === 'object') return tr('{0} 项', Object.keys(value).length)
  return String(value || '—')
}

export function TransferPanel({ settings, themes, plugins, save, blocked }: TransferProps) {
  const input = useRef<HTMLInputElement>(null)
  const [status, note] = useState('')
  const [busy, setBusy] = useState(false)
  const [agents, includeAgents] = useState(false)
  const [templates, includeTemplates] = useState(false)
  const [plan, preview] = useState<Plan>()
  const [ack, confirm] = useState(false)
  const [recovery, setRecovery] = useState<RecoveryState>()
  const refresh = () =>
    api
      .recoveryState()
      .then(setRecovery)
      .catch(() => note(tr('无法读取恢复点。')))
  useEffect(() => {
    void refresh()
  }, [])
  const choose = (next?: Plan) => {
    note('')
    confirm(false)
    preview(next)
  }
  const changes = (Object.keys(plan?.patch ?? {}) as (keyof AppSettings)[]).filter(
    (key) => JSON.stringify(settings[key]) !== JSON.stringify(plan?.patch[key])
  )
  const locked = blocked || busy
  return (
    <Group title={tr('备份与迁移')}>
      <section className="health-pane">
        <p>
          {tr('迁移外观、终端偏好和快捷键。插件只导出清单，不自动安装。SSH 连接、历史记录和授权不会导出。')}
        </p>
        <div className="transfer-options">
          <label>
            <input type="checkbox" checked={agents} onChange={(e) => includeAgents(e.target.checked)} />
            {tr('自定义 Agent（含命令和参数）')}
          </label>
          <label>
            <input type="checkbox" checked={templates} onChange={(e) => includeTemplates(e.target.checked)} />
            {tr('本地工作区模板（含路径，不含启动命令）')}
          </label>
        </div>
        {(agents || templates) && (
          <p className="health-warning">{tr('文件为明文，导出前请检查参数和路径中的敏感信息。')}</p>
        )}
        <div className="health-actions">
          <button
            disabled={locked}
            data-setting="backup"
            onClick={() => {
              choose()
              try {
                const { raw, skipped } = makeExport(settings, themes, plugins, agents, templates)
                download(raw, 'felmux-settings.json')
                note(tr('已生成备份，跳过 {0} 个非本地或不兼容的模板。', skipped))
              } catch {
                note(tr('无法导出，请检查配置或减小备份大小。'))
              }
            }}
          >
            {tr('导出配置')}
          </button>
          <button disabled={locked} data-setting="import" onClick={() => input.current?.click()}>
            {tr('导入配置')}
          </button>
          <input
            type="file"
            ref={input}
            hidden
            accept=".json,application/json"
            data-import-settings
            onChange={async (e) => {
              const file = e.target.files?.[0]
              e.target.value = ''
              if (!file) return
              setBusy(true)
              choose()
              try {
                if (file.size > maxTransfer) throw Error('limit')
                choose(planTransfer(await file.text(), plugins))
              } catch {
                note(tr('无效或不兼容的配置文件。最大 2 MiB。'))
              } finally {
                setBusy(false)
              }
            }}
          />
        </div>
        {recovery?.damaged && (
          <p className="health-warning" role="alert">
            {tr('配置文件损坏，已临时使用可用备份或默认值。再次保存时会保留损坏的原文件。')}
          </p>
        )}
        {recovery?.backupFailed && (
          <p className="health-warning">{tr('无法创建升级恢复点，请检查磁盘空间和权限。')}</p>
        )}
        {recovery?.points.map((point) => (
          <div key={point.kind} className="health-restart">
            <div>
              <strong>
                {point.kind === 'upgrade'
                  ? tr('升级前配置')
                  : point.kind === 'previous'
                    ? tr('上次修改前')
                    : tr('导入前配置')}
              </strong>
              <small>
                {new Date(point.at).toLocaleString()} · {point.release}
              </small>
            </div>
            <button
              disabled={locked}
              data-recover={point.kind}
              onClick={() => {
                try {
                  choose({
                    patch: point.settings,
                    source: point.kind,
                    add: [],
                    missing: [],
                    skipped: 0,
                    remove: point.kind === 'import' ? undoTemplates(point.at) : []
                  })
                } catch {
                  note(tr('无法读取恢复点。'))
                }
              }}
            >
              {tr('预览恢复')}
            </button>
          </div>
        ))}
        {plan && (
          <section className="transfer-preview" data-transfer-preview>
            <strong>{tr('确认变更（{0}）', changes.length)}</strong>
            <ul>
              {changes.map((key) => (
                <li key={key}>
                  {label(key)} · {summarize(settings[key])} → {summarize(plan.patch[key])}
                </li>
              ))}
            </ul>
            {plan.source !== 'file' && (
              <p className="health-warning">
                {tr('恢复会覆盖当前设置，包括 SSH 连接和自定义 Agent。不会关闭运行中的终端。')}
              </p>
            )}
            {plan.source === 'file' && (
              <p>
                {tr('追加 {0} 个工作区，跳过 {1} 个同名模板。', plan.add.length, plan.skipped)}{' '}
                {plan.add.map((w) => w.name).join(' · ')}
              </p>
            )}
            {!!plan.remove.length && <p>{tr('撤回 {0} 个未改动的导入模板。', plan.remove.length)}</p>}
            {!!plan.missing.length && (
              <p>
                {tr('本机缺少的插件')} · {plan.missing.join(', ')}
              </p>
            )}
            {plan.source === 'file' && plan.patch.customAgents && (
              <>
                {plan.patch.customAgents.map((a) => (
                  <pre key={a.id}>
                    {a.name} · {a.argv.join(' ')}
                  </pre>
                ))}
                <label>
                  <input type="checkbox" checked={ack} onChange={(e) => confirm(e.target.checked)} />
                  {tr('我已核对命令，并同意替换本机自定义 Agent 列表。')}
                </label>
              </>
            )}
            <div className="health-actions">
              <button disabled={locked} onClick={() => choose()}>
                {tr('取消')}
              </button>
              <button
                className="primary"
                data-apply-settings
                disabled={
                  locked ||
                  (!changes.length && !plan.add.length && !plan.remove.length && !recovery?.damaged) ||
                  !!(plan.source === 'file' && plan.patch.customAgents && !ack)
                }
                onClick={async () => {
                  setBusy(true)
                  try {
                    await applyPlan(plan, save)
                    choose()
                    note(tr('配置已更新。'))
                  } catch {
                    note(tr('无法应用配置，请检查可用空间和写入权限。'))
                  } finally {
                    setBusy(false)
                    void refresh()
                  }
                }}
              >
                {tr('确认应用')}
              </button>
            </div>
          </section>
        )}
        <div role="status" data-transfer-status>
          {status}
        </div>
      </section>
    </Group>
  )
}
