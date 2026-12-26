import { useEffect, useState, useRef } from 'react'
import { tr, type Message } from '../../shared/i18n'
import { compareVersions, pluginLabel } from '../../shared/pluginRuntime'
import type { PackagePreview, PluginIssue, PluginSummary, PluginInfo } from '../../shared/types'
import { api } from './api'
import { restartPlugin, suspendPanel, type HostSnapshot } from './pluginHost'
import { terminalText } from './PluginPermissionModal'

interface Props {
  infos: PluginInfo[]
  runtime: HostSnapshot['runtime']
  onOpen: (id: string) => void
  onChanged: () => Promise<void>
}
const states: Record<string, Message> = {
  idle: '按需加载',
  loading: '加载中…',
  running: '正在运行',
  failed: '加载失败',
  disabled: '已禁用',
  prompt: '等待授权',
  denied: '已拒绝'
}
const reasons: Record<PluginIssue['reason'], Message> = {
  preferences: '插件配置无法读取，相关插件已暂停。请修复文件后重启应用。',
  invalid: '无效清单或资源',
  unsupported: '不支持的接口版本',
  duplicate: '已存在同名插件',
  limit: '已达数量上限'
}
function claims(p: PluginSummary) {
  const r = p.permissions
  return [
    ...(r?.terminal ?? []).map((s) => tr(terminalText[s])),
    ...(r?.fs ?? []).map((s) => (s === 'read' ? tr('文件读取') : tr('文件写入'))),
    ...(r?.connect ?? [])
  ]
}

export function PluginManager({ infos, onOpen, onChanged, runtime }: Props) {
  const [dir, setDir] = useState('')
  const [issues, setIssues] = useState<PluginIssue[]>([])
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof api.pluginCatalog>>>({
    samples: [],
    safe: false
  })
  const [section, setSection] = useState('installed')
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState('all')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [preview, setPreview] = useState<PackagePreview | null>(null)
  const review = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (preview) review.current?.scrollIntoView({ block: 'nearest' })
  }, [preview])
  const [removing, setRemoving] = useState('')
  const [note, setNote] = useState('')
  useEffect(() => {
    void api.pluginCatalog().then(setCatalog)
    void api.pluginsDirPath().then(setDir)
  }, [])
  useEffect(() => {
    void api.pluginIssues().then(setIssues)
  }, [infos])

  async function run(action: () => Promise<unknown>, message?: Message) {
    if (busy) return
    setError('')
    setNote('')
    setBusy(true)
    try {
      await action()
      if (message) setNote(tr(message))
    } catch (e) {
      setError(
        String(e).includes('identical')
          ? tr('插件包已安装，内容相同。')
          : String(e).includes('import:')
            ? tr('插件导入失败，请检查模块依赖。') + ' ' + String(e).split('import:').pop()?.slice(0, 220)
            : String(e).includes('SyntaxError')
              ? tr('插件脚本语法错误，未安装。')
              : tr('无法操作插件，请检查包格式、同名插件和目录权限。')
      )
    } finally {
      setBusy(false)
    }
  }
  const pick = (example: boolean | string) =>
    run(async () => {
      setPreview(null)
      setRemoving('')
      setPreview(await api.previewPlugin(example))
    })
  const install = (pkg: PackagePreview) =>
    run(async () => {
      setPreview(null)
      await api.installPlugin(pkg.digest)
      await onChanged()
      setQuery('')
      setSection('installed')
      setFilter('community')
    }, '插件已安装')
  const matches = infos.filter(
    (p) =>
      (section !== 'runtime' ||
        (!!p.entry && !!runtime[p.id] && !['idle', 'disabled'].includes(runtime[p.id].state))) &&
      (filter === 'all' || (filter === 'builtin') === !!p.builtin) &&
      [p.id, p.author, p.name, p.locale?.name, p.description, p.locale?.description]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  )
  const running = Object.values(runtime).filter((p) => p.state === 'running').length
  const updates = catalog.samples.filter((pkg) =>
    infos.some(
      (p) =>
        p.id === pkg.id &&
        p.packageDigest &&
        p.packageDigest !== pkg.digest &&
        compareVersions(p.version, pkg.version) < 0
    )
  )
  return (
    <section className="plugin-center">
      <div className="plugin-toolbar">
        <strong>{tr('插件中心')}</strong>
        <button
          className="plugin-btn"
          data-key="plugin-rescan"
          disabled={busy}
          onClick={() => void run(onChanged)}
        >
          {tr('重新扫描')}
        </button>
        <button
          className="plugin-btn primary"
          disabled={busy || catalog.safe}
          onClick={() => void pick(false)}
        >
          {tr('安装插件包')}
        </button>
      </div>
      <div className="plugin-tabs">
        {['installed', 'discover', 'updates', 'runtime'].map((key, i) => (
          <button
            key={key}
            className="plugin-btn"
            data-key={'plugin-' + key}
            aria-pressed={section === key}
            onClick={() => {
              setSection(key)
              setFilter('all')
              setQuery('')
              setRemoving('')
              setPreview(null)
              setError('')
              setNote('')
            }}
          >
            {[tr('已安装'), tr('发现'), tr('可用更新'), tr('运行诊断')][i]}{' '}
            {i === 0 ? infos.length : i === 2 ? updates.length : i === 3 ? running : ''}
          </button>
        ))}
      </div>
      {catalog.safe ? (
        <p className="plugin-warning">{tr('安全模式下只加载内置插件。')}</p>
      ) : (
        section === 'installed' && (
          <div className="plugin-promo">
            <span>{tr('导入 .tmplugin 文件，或安装一个可离线使用的专注计时器示例。')}</span>
            <button
              className="plugin-btn"
              data-key="plugin-example"
              disabled={busy}
              onClick={() => void pick(true)}
            >
              {tr('体验社区示例')}
            </button>
          </div>
        )
      )}
      {(section === 'discover' || section === 'updates') && (
        <>
          <p className="settings-note">
            {tr('离线索引随应用更新。社区作者独立维护的作品可在 GitHub 查看。')}
          </p>
          <div className="sample-grid">
            {(section === 'discover' ? catalog.samples : updates).map((p) => {
              const view = pluginLabel(p),
                installed = infos.find((info) => info.id === p.id)
              return (
                <article className="sample-tile" key={p.id}>
                  <strong>{view.name}</strong>
                  <div className="plugin-meta">
                    {p.author} · {p.license} · v{p.version}
                  </div>
                  <p>{view.description}</p>
                  <button
                    data-key={'sample-' + p.id}
                    className="plugin-btn primary"
                    disabled={
                      busy ||
                      catalog.safe ||
                      installed?.packageDigest === p.digest ||
                      (!!installed && !installed.packageDigest)
                    }
                    onClick={() => void pick(p.id)}
                  >
                    {installed?.packageDigest === p.digest ? tr('已安装') : tr('查看安装预览')}
                  </button>
                </article>
              )
            })}
          </div>
          {section === 'updates' && !updates.length && <p>{tr('索引中没有可用更新。')}</p>}
          <div className="plugin-actions">
            <button
              className="plugin-btn"
              onClick={() =>
                api.openExternal(
                  'https://github.com/wskgithub/term-manager/issues?q=is%3Aissue%20%22%5BPlugin%5D%22%20in%3Atitle'
                )
              }
            >
              {tr('查看社区作品')} ↗
            </button>
            <button
              className="plugin-btn"
              onClick={() =>
                api.openExternal(
                  'https://github.com/wskgithub/term-manager/issues/new?template=share_plugin.md'
                )
              }
            >
              {tr('分享我的插件')} ↗
            </button>
          </div>
        </>
      )}
      {error && (
        <div role="alert" className="settings-note plugin-warning">
          {error}
        </div>
      )}
      {note && <div role="status">{note}</div>}
      {preview && (
        <div ref={review} className="plugin-card plugin-preview" data-key="plugin-preview">
          <div className="plugin-card-head">
            <strong>
              {tr('插件包预览')} · {pluginLabel(preview).name}
            </strong>
            <code>
              {preview.previous ? preview.previous + ' → ' : ''}
              {preview.version}
            </code>
          </div>
          <p>{pluginLabel(preview).description}</p>
          <p>
            {preview.id} · {preview.author} · API {preview.apiVersion} ·{' '}
            {preview.activation === 'panel' ? tr('按需加载') : tr('启动时加载')}
          </p>
          <p>{claims(preview).join(' · ') || tr('无需额外权限')}</p>
          {preview.previous && (
            <div className="plugin-warning">
              {tr('当前版本权限')} ·{' '}
              {claims({ ...preview, permissions: preview.previousPermissions }).join(' · ') ||
                tr('无需额外权限')}
              {preview.previousAuthor !== preview.author && <p>{tr('作者已更改，更新前请核对来源。')}</p>}
              <p>{tr('替换后可恢复上一个版本，插件数据不会回退。')}</p>
            </div>
          )}
          <code className="plugin-meta">SHA-256 {preview.digest}</code>
          <p>{tr('请仅安装可信来源的插件。作者信息由插件自行声明。')}</p>
          <div className="plugin-actions">
            <button className="plugin-btn" disabled={busy} onClick={() => setPreview(null)}>
              {tr('取消')}
            </button>
            <button
              className="plugin-btn primary"
              data-key="plugin-install"
              disabled={busy}
              onClick={() => void install(preview)}
            >
              {preview.previous
                ? compareVersions(preview.version, preview.previous) < 0
                  ? tr('确认降级')
                  : compareVersions(preview.version, preview.previous) === 0
                    ? tr('替换同版本')
                    : tr('确认更新')
                : tr('确认安装')}
            </button>
          </div>
        </div>
      )}
      {(section === 'installed' || section === 'runtime') && (
        <>
          {section === 'runtime' && (
            <p className="settings-note">
              {tr('查看运行状态、启动耗时与订阅。休眠会释放脚本，重新打开时恢复加载。')}
            </p>
          )}
          <div className="plugin-toolbar">
            <input
              type="search"
              className="plugin-filter"
              placeholder={tr('按名称、作者或 ID 搜索')}
              aria-label={tr('按名称、作者或 ID 搜索')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {(['all', 'builtin', 'community'] as const).map((key, i) => (
              <button
                key={key}
                className="plugin-btn"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {[tr('全部'), tr('官方内置'), tr('社区')][i]}
              </button>
            ))}
          </div>
          {!!issues.length && (
            <details className="plugin-warning">
              <summary>
                {tr('扫描诊断')} · {issues.length}
              </summary>
              {issues.map((issue, i) => (
                <p key={i}>
                  {issue.source} · {tr(reasons[issue.reason])}
                </p>
              ))}
            </details>
          )}
          {!matches.length && <div className="settings-note">{tr('未找到匹配的插件')}</div>}
          {matches.map((p) => {
            const view = pluginLabel(p)
            const live = runtime[p.id]
            const perm = p.permDecision
            const state = p.disabled ? 'disabled' : p.entry ? live?.state : undefined
            const rawClaims = [
              ...(p.permissions?.terminal ?? []),
              ...(p.permissions?.fs ?? []),
              ...(p.permissions?.connect ?? [])
            ]
            const granted = perm?.decided && !perm.denied
            const restart = (reset: boolean) =>
              run(async () => {
                if (reset) await api.resetPluginPermission(p.id)
                restartPlugin(p.id)
                await onChanged()
              })
            return (
              <article key={p.id} className="plugin-card" data-plugin={p.id} data-state={state}>
                <div className="plugin-card-head">
                  {p.builtin && p.panel?.icon && !p.disabled && (
                    <img width={21} height={21} alt="" src={'tmplug://' + p.id + '/' + p.panel.icon} />
                  )}
                  <span className="plugin-name">{view.name}</span>
                  <span className="plugin-version">{p.version ? 'v' + p.version : ''}</span>
                  <span className="plugin-badge">{p.entry ? tr('代码级') : tr('声明式')}</span>
                  <span className={'plugin-badge' + (p.builtin ? ' builtin' : '')}>
                    {p.builtin ? tr('官方') : p.packageDigest ? tr('插件包') : tr('手动安装')}
                  </span>
                  <label className="settings-checkbox plugin-enable">
                    <input
                      type="checkbox"
                      data-plugin-enable={p.id}
                      aria-label={tr('启用 {0}', view.name)}
                      disabled={busy}
                      checked={!p.disabled}
                      onChange={() =>
                        void run(async () => {
                          await api.setPluginEnabled(p.id, !!p.disabled)
                          await onChanged()
                        })
                      }
                    />
                    <span className="switch" aria-hidden="true" />
                  </label>
                </div>
                {view.description && <p className="plugin-summary">{view.description}</p>}
                <div className="plugin-meta">
                  {[
                    p.author,
                    p.id,
                    p.entry
                      ? 'API ' + p.apiVersion
                      : tr(
                          ' · {0} 个 profile · {1} 条命令 · {2} 个主题',
                          p.profiles.length,
                          p.commands.length,
                          p.themes.length
                        )
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </div>
                {live?.loadMs !== undefined && (
                  <div className="plugin-meta">
                    {tr('启动 {0} ms · {1} 个订阅', live.loadMs, live.listeners)}{' '}
                    {p.activation === 'panel' && (
                      <button
                        className="plugin-btn"
                        title={tr('释放面板会丢失未保存的输入')}
                        data-key="suspend"
                        onClick={() => suspendPanel(p.id)}
                      >
                        {tr('休眠')}
                      </button>
                    )}
                  </div>
                )}
                {live?.error && <p className="plugin-warning">{live.error}</p>}
                <div className="plugin-actions">
                  {state && <span className="plugin-state">{tr(states[state])}</span>}
                  {!p.disabled && p.panel && (
                    <button className="plugin-btn" data-key="plugin-show" onClick={() => onOpen(p.id)}>
                      {tr('打开面板')}
                    </button>
                  )}
                  {!p.disabled && p.entry && (
                    <button className="plugin-btn" disabled={busy} onClick={() => void restart(false)}>
                      {tr('重新加载')}
                    </button>
                  )}
                  {p.canRollback && (
                    <button
                      className="plugin-btn"
                      data-key="plugin-rollback"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          setPreview(null)
                          setRemoving('')
                          setPreview(await api.reviewPrevious(p.id, p.packageDigest!))
                        })
                      }
                    >
                      {tr('回退到上一版')}
                    </button>
                  )}
                  {p.packageDigest && (
                    <button
                      className="plugin-btn danger"
                      data-key="plugin-remove"
                      disabled={busy}
                      onClick={() => setRemoving(p.id)}
                    >
                      {tr('移除')}
                    </button>
                  )}
                </div>
                {perm && (
                  <details className="plugin-perm" open={!!perm.denied}>
                    <summary>
                      {tr('授权管理')} · {claims(p).length} · {perm.session && tr('仅本次运行有效')}{' '}
                      {granted
                        ? perm.omit?.length
                          ? tr('部分授权')
                          : tr('已授权')
                        : perm.denied
                          ? tr('已拒绝')
                          : tr('未授权')}
                    </summary>
                    {claims(p).map((s, i) => (
                      <div key={s} className="plugin-perm-item">
                        <span
                          className={
                            'plugin-perm-state' + (granted && !perm.omit?.includes(rawClaims[i]) ? ' ok' : '')
                          }
                        >
                          {granted && !perm.omit?.includes(rawClaims[i]) ? '✓' : '·'}
                        </span>
                        <code>{s}</code>
                      </div>
                    ))}
                    {!p.disabled && (
                      <button
                        className="plugin-btn"
                        data-key="plugin-reset-perm"
                        disabled={busy}
                        onClick={() => void restart(true)}
                      >
                        {tr('重新询问权限')}
                      </button>
                    )}
                  </details>
                )}
                {removing === p.id && (
                  <div className="plugin-actions">
                    <span>{tr('保留本地数据，移除后需重新授权。')}</span>
                    <button className="plugin-btn" onClick={() => setRemoving('')}>
                      {tr('取消')}
                    </button>
                    <button
                      className="plugin-btn danger"
                      data-key="plugin-remove-confirm"
                      disabled={busy}
                      onClick={() =>
                        void run(async () => {
                          await api.removePlugin(p.id, p.packageDigest!)
                          if (filter === 'community' && matches.length === 1) {
                            setQuery('')
                            setFilter('all')
                          }
                          setRemoving('')
                          await onChanged()
                        }, '已移除插件包')
                      }
                    >
                      {tr('确认移除')}
                    </button>
                  </div>
                )}
              </article>
            )
          })}
        </>
      )}
      <div className="plugin-toolbar">
        <span className="plugin-dir-path">{dir}</span>
        <button
          className="plugin-btn"
          data-key="plugin-open-dir"
          onClick={() =>
            void run(async () => {
              if ((await api.openPluginsDir()).error) throw Error('open')
            })
          }
        >
          {tr('开发者目录')}
        </button>
      </div>
    </section>
  )
}
