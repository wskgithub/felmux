import { useState, useEffect } from 'react'
import { tr } from '../../../../shared/i18n'
import type { HealthSnapshot } from '../../../../shared/contracts/settings'
import type { PluginIssue } from '../../../../shared/types'
import { api, type PluginInfo } from '../../app/api'
import { reasons } from '../../plugins/PluginManager'
import { Group } from '../SettingsControls'

export function Health({ plugins }: { plugins: PluginInfo[] }) {
  const [snapshot, set] = useState<HealthSnapshot>()
  const [issues, setIssues] = useState<PluginIssue[]>([])
  const [busy, setBusy] = useState(false)
  const [status, message] = useState('')
  const [webgl, render] = useState(false)
  async function refresh() {
    setBusy(true)
    message('')
    try {
      const [metrics, errors] = await Promise.all([api.health(), api.pluginIssues()])
      set(metrics)
      setIssues(errors)
      render(!!document.querySelector('.xterm-screen canvas:not(.xterm-link-layer)'))
    } catch {
      message(tr('检测失败，请重试。'))
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    void refresh()
  }, [])
  const h = snapshot
  const active = plugins.filter((p) => !p.disabled).length
  return (
    <Group title={tr('运行健康')}>
      <section className="health-pane">
        {h && (
          <>
            <div className="health-grid" data-health={h.connection}>
              {[
                [
                  tr('终端连接'),
                  h.connection === 'ready'
                    ? tr('已连接')
                    : h.connection === 'connecting'
                      ? tr('正在连接')
                      : tr('连接失败')
                ],
                ['tmux', h.tmux === 'unavailable' ? tr('不可用') : h.tmux.replace(/^tmux /, '')],
                [tr('传输引擎'), h.transport === 'rust' ? 'Rust' : 'TypeScript'],
                [tr('图形渲染'), h.gpuOff ? tr('已禁用 GPU') : webgl ? 'WebGL' : tr('DOM 渲染')],
                [tr('窗格 · 后台'), h.panes + ' · ' + h.parkedPanes],
                [tr('已启用插件'), active + ' / ' + plugins.length],
                [tr('应用内存'), h.pss === null ? '—' : h.pss + ' MiB PSS'],
                [
                  tr('运行时间'),
                  tr('{0} 小时 {1} 分钟', Math.floor(h.uptime / 3600), Math.floor(h.uptime / 60) % 60)
                ]
              ].map(([label, value]) => (
                <div key={label}>
                  <small>{label}</small>
                  <strong>{value}</strong>
                </div>
              ))}
            </div>
            {h.safePlugins && <p className="health-warning">{tr('本次启动已跳过第三方插件。')}</p>}
            {issues.length > 0 && (
              <details className="health-warning">
                <summary>{tr('插件加载问题（{0}）', issues.length)}</summary>
                {issues.map((i, n) => (
                  <p key={n}>
                    {i.source} · {tr(reasons[i.reason])}
                  </p>
                ))}
              </details>
            )}
          </>
        )}
        <div className="health-actions">
          <button data-setting="health" disabled={busy} onClick={() => void refresh()}>
            {busy ? tr('检测中…') : tr('重新检测')}
          </button>
          <button
            onClick={async () => {
              try {
                api.writeClipboard(await api.diagnostics())
                message(tr('诊断信息已复制。'))
              } catch {
                message(tr('检测失败，请重试。'))
              }
            }}
          >
            {tr('复制诊断信息')}
          </button>
        </div>
        {h && (
          <div className="health-restart">
            <p>
              {h.queued
                ? tr('下次启动将跳过第三方插件并禁用 GPU，仅生效一次。')
                : tr('安全启动仅在下次完全退出并重新打开后生效。第三方插件和 GPU 将暂停一次。')}
            </p>
            <button
              data-setting="safeStart"
              aria-pressed={h.queued}
              disabled={busy}
              onClick={async () => {
                setBusy(true)
                message('')
                try {
                  const queued = await api.queueSafeStart(!h.queued)
                  set({ ...h, queued })
                } catch {
                  message(tr('无法保存设置，请检查配置目录权限和磁盘空间。'))
                } finally {
                  setBusy(false)
                }
              }}
            >
              {h.queued ? tr('取消安全启动') : tr('下次安全启动')}
            </button>
          </div>
        )}
        <div role="status">{status}</div>
      </section>
    </Group>
  )
}
