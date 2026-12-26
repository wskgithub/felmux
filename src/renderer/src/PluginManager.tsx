import { tr } from '../../shared/i18n'
import { useEffect, useState } from 'react'
import { api, type PluginInfo } from './api'

interface Props {
  infos: PluginInfo[]
  /** 动作（禁用/重批权限）后的回流刷新（= App 的 refreshProfiles：重拉数据并重挂/拆除代码帧） */
  onChanged: () => Promise<void>
}

/**
 * 设置页「插件」节：已装插件卡片（禁用开关 + 权限展示与重新询问）+ 插件目录行。
 * 卸载语义保持文件夹模型（删除即卸载），这里不做删除按钮；权限重新决定复用
 * 全局批准弹窗（重新询问 = 清除决策，下次扫描弹框）
 */
export function PluginManager({ infos, onChanged }: Props) {
  const [dirPath, setDirPath] = useState('')

  // 插件目录路径只在挂载时取一次（userData 不会变）；openPluginsDir 的副作用
  // 是打开文件管理器，路径获取单独走 IPC 返回值，不在这里触发打开
  useEffect(() => {
    let alive = true
    void api.pluginsDirPath().then((p) => {
      if (alive) setDirPath(p)
    })
    return () => {
      alive = false
    }
  }, [])

  // 开关是受控组件。等列表刷新后再接受下一次点击，避免沿用上一次的 checked。
  const [saving, setSaving] = useState('')
  const [error, setError] = useState('')
  const setEnabled = async (id: string, enabled: boolean) => {
    if (saving) return
    setSaving(id)
    setError('')
    try {
      await api.setPluginEnabled(id, enabled)
      await onChanged()
    } catch {
      setError(tr('无法更新插件状态，请检查配置目录是否可写后重试。'))
    } finally {
      setSaving('')
    }
  }

  const resetPerm = (id: string) => {
    // 清除决策 → onChanged 重扫 → 未决策状态触发全局批准弹窗（压在设置页之上，
    // Esc=拒绝/Enter=允许），决策落盘后 App 会再回流刷新本节
    void api.resetPluginPermission(id).then(onChanged)
  }

  const openDir = () => {
    void api.openPluginsDir()
  }

  return (
    <>
      <section className="settings-group">
        <div className="settings-group-title">{tr('已安装插件')}</div>
        {error && <div role="alert" className="settings-note">{error}</div>}
        {infos.length === 0 && (
          <div className="settings-note">
            <span>{tr('未安装插件——把插件文件夹放进 ')}{dirPath || tr('插件目录')}{tr('（下方可打开），打开命令面板或 + 菜单时自动加载')}</span>
          </div>
        )}
        {infos.map((p) => {
          // 权限展示：connect 与 fs 任一有声明即展示（决策状态一起看）
          const hasConnect = !!(p.entry && p.permissions?.connect?.length)
          const hasFs = !!(p.entry && p.permissions?.fs?.length)
          const perm = hasConnect || hasFs ? p.permDecision : undefined
          return (
            <div key={p.id} className="plugin-card" data-plugin={p.id}>
              <div className="plugin-card-head">
                <span className="plugin-name">{p.builtin && p.id === 'files' ? tr('文件面板') : p.name}</span>
                {p.version && <span className="plugin-version">v{p.version}</span>}
                <span className="plugin-badge">{p.entry ? tr('代码级') : tr('声明式')}</span>
                {p.panel && <span className="plugin-badge">{tr('面板')}</span>}
                {p.builtin && <span className="plugin-badge builtin">{tr('官方')}</span>}
                {p.disabled && <span className="plugin-badge off">{tr('已禁用')}</span>}
                <label className="settings-checkbox plugin-enable" title={p.disabled ? tr('启用') : tr('禁用')}>
                  <input
                    type="checkbox"
                    data-plugin-enable={p.id}
                    disabled={!!saving}
                    aria-busy={saving === p.id}
                    checked={!p.disabled}
                    onChange={(e) => void setEnabled(p.id, e.target.checked)}
                  />
                  <span className="switch" aria-hidden="true" />
                </label>
              </div>
              <div className="plugin-meta">
                id: {p.id}
                {p.disabled
                  ? tr(' · 贡献已全部移除（代码帧与声明式 profile/命令/主题）')
                  : tr(' · {0} 个 profile · {1} 条命令 · {2} 个主题', p.profiles.length, p.commands.length, p.themes.length)}
                {p.builtin ? tr(' · 来自安装包，可在用户插件目录放同 id 插件覆盖') : ''}
              </div>
              {perm && (
                <div className="plugin-perm">
                  <div className="plugin-perm-title">{tr('权限（')}{perm.hosts.length + perm.fs.length}{tr(' 项声明）')}{perm.denied ? tr(' · 已拒绝') : !perm.decided ? tr(' · 未决策') : ''}
                  </div>
                  <div className="plugin-perm-list">
                    {hasFs &&
                      perm.fs.map((s) => (
                        <div key={`fs-${s}`} className="plugin-perm-item">
                          <span
                            className={'plugin-perm-state' + (perm.fsGranted.includes(s) ? ' ok' : '')}
                          >
                            {perm.fsGranted.includes(s) ? '✓' : '·'}
                          </span>
                          <code>fs:{s}</code>
                          <span className="plugin-perm-label">
                            {perm.fsGranted.includes(s) ? tr('已授权') : tr('未授权')}
                          </span>
                        </div>
                      ))}
                    {hasConnect &&
                      perm.hosts.map((h) => (
                        <div key={h} className="plugin-perm-item">
                          <span className={'plugin-perm-state' + (perm.granted.includes(h) ? ' ok' : '')}>
                            {perm.granted.includes(h) ? '✓' : '·'}
                          </span>
                          <code>{h}</code>
                          <span className="plugin-perm-label">
                            {perm.granted.includes(h) ? tr('已授权') : tr('未授权')}
                          </span>
                        </div>
                      ))}
                  </div>
                  <div className="plugin-actions">
                    <button className="plugin-btn" data-key="plugin-reset-perm" onClick={() => resetPerm(p.id)}>{tr('重新询问权限')}</button>
                    <span className="settings-hint">{tr('清除当前决策并重新弹批准框；拒绝后插件保持零网络、零文件访问')}</span>
                  </div>
                </div>
              )}
            </div>
          )
        })}
      </section>
      <section className="settings-group">
        <div className="settings-group-title">{tr('插件目录')}</div>
        <div className="settings-row">
          <div className="settings-ctrl">
            <span className="plugin-dir-path">{dirPath || '…'}</span>
            <button className="plugin-btn" data-key="plugin-open-dir" onClick={openDir}>{tr('打开目录')}</button>
          </div>
        </div>
        <div className="settings-note">
          <span>{tr('文件夹放进去即安装（打开命令面板 / + 菜单 / 设置页时自动重扫）；删除文件夹即卸载；改 manifest 版本号会让代码插件重新加载')}</span>
        </div>
      </section>
    </>
  )
}
