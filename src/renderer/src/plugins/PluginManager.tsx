import { useEffect, useState, useRef } from 'react'
import { tr, type Message } from '../../../shared/i18n'
import { compareVersions, pluginLabel } from '../../../shared/pluginRuntime'
import type { MarketItem, PackagePreview, PluginIssue, PluginSummary, PluginInfo } from '../../../shared/types'
import { api } from '../app/api'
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
export const reasons: Record<PluginIssue['reason'], Message> = {
  publisher: '签名密钥与已绑定的来源不符，已阻止加载。',
  signature: '插件包签名无效。',
  preferences: '插件配置无法读取，相关插件已暂停。请修复文件后重启应用。',
  invalid: '无效清单或资源',
  unsupported: '不支持的接口版本',
  duplicate: '已存在同名插件',
  limit: '已达数量上限'
}
// Keep the installed manifest and its permission digest intact across the rebrand.
function displayAuthor(p: PluginInfo) {
  return p.builtin && p.author === 'Term Manager' ? 'Felmux' : p.author
}

function claims(p: PluginSummary) {
  const r = p.permissions
  return [
    ...(r?.terminal ?? []).map((s) => tr(terminalText[s])),
    ...(r?.fs ?? []).map((s) =>
      s === 'folder'
        ? tr('选择只读目录')
        : s === 'pick'
          ? tr('选择单个文本文件')
          : s === 'read'
            ? tr('文件读取')
            : tr('文件写入')
    ),
    ...(r?.connect ?? [])
  ]
}

function PermissionChanges({ pkg }: { pkg: PackagePreview }) {
  const before = claims({ ...pkg, permissions: pkg.previousPermissions })
  const after = claims(pkg)
  const added = after.filter((name) => !before.includes(name))
  const removed = before.filter((name) => !after.includes(name))
  return (
    <>
      {!!added.length && (
        <p className="plugin-warning" data-key="added-permissions">
          + {tr('新增权限')} · {added.join(' · ')}
        </p>
      )}
      {!!removed.length && (
        <p data-key="removed-permissions">
          − {tr('移除权限')} · {removed.join(' · ')}
        </p>
      )}
    </>
  )
}

function Fingerprint({ signer }: { signer: string }) {
  return (
    <div className="plugin-key" data-key="plugin-signer">
      <span>{tr('签名密钥指纹')} · Ed25519</span>
      <code>{signer}</code>
    </div>
  )
}

function matchesPermissionFilter(p: PluginInfo, filter: string) {
  const d = p.permDecision
  if (!d) return false
  switch (filter) {
    case 'granted':
      return d.decided && !d.denied
    case 'session':
      return !!d.session
    case 'denied':
      return !!d.denied
    case 'pending':
      return !d.decided
    default:
      return true
  }
}

export function PluginManager({ infos, onOpen, onChanged, runtime }: Props) {
  const [dir, setDir] = useState('')
  const [issues, setIssues] = useState<PluginIssue[]>([])
  const [catalog, setCatalog] = useState<Awaited<ReturnType<typeof api.pluginCatalog>>>({
    samples: [],
    safe: false
  })
  const [source, setSource] = useState(() => localStorage.getItem('term-manager.market.url') ?? '')
  const [remote, setRemote] = useState<MarketItem[]>()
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
      if (String(e).includes('market-index'))
        return setError(tr('无法读取目录。请核对 HTTPS 地址、网络和索引格式。'))
      if (String(e).includes('market-package')) return setError(tr('下载或校验失败。请刷新目录后重试。'))
      if (String(e).includes('publisher')) return setError(tr('签名来源不同，无法替换此插件。'))
      if (String(e).includes('signature')) return setError(tr(reasons.signature))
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
  const permissions = section === 'permissions'
  const searchHint = permissions ? tr('按插件或权限搜索') : tr('按名称、作者或 ID 搜索')
  const choices = permissions
    ? ['all', 'granted', 'session', 'denied', 'pending']
    : section === 'installed'
      ? ['all', 'builtin', 'community', 'enabled', 'disabled']
      : ['all', 'builtin', 'community']
  const labels = permissions
    ? [tr('全部'), tr('已授权'), tr('仅本次'), tr('已拒绝'), tr('未授权')]
    : [tr('全部'), tr('官方内置'), tr('社区'), tr('已启用'), tr('已停用')]
  const matches = infos.filter(
    (p) =>
      (section !== 'runtime' ||
        (!!p.entry && !!runtime[p.id] && !['idle', 'disabled'].includes(runtime[p.id].state))) &&
      (permissions
        ? matchesPermissionFilter(p, filter)
        : filter === 'enabled' || filter === 'disabled'
          ? (filter === 'disabled') === !!p.disabled
          : filter === 'all' || (filter === 'builtin') === !!p.builtin) &&
      [
        p.id,
        p.author,
        displayAuthor(p),
        p.name,
        p.locale?.name,
        p.description,
        p.locale?.description,
        ...(permissions ? claims(p) : [])
      ]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
  )
  const running = Object.values(runtime).filter((p) => p.state === 'running').length
  const entries = [
    ...catalog.samples.map((p) => ({ ...p, online: false })),
    ...(remote ?? []).map((p) => ({ ...p, online: true }))
  ]
  const updates = entries.filter((pkg) =>
    infos.some(
      (p) =>
        p.id === pkg.id &&
        p.packageDigest &&
        p.signer === pkg.signer &&
        p.packageDigest !== pkg.digest &&
        compareVersions(p.version, pkg.version) < 0
    )
  )
  const catalogView = section === 'discover' || section === 'updates'
  const listed = section === 'discover' ? entries : updates
  const packages = catalogView
    ? listed.filter((p) =>
        [p.id, p.name, p.description, p.author, pluginLabel(p).name, pluginLabel(p).description]
          .join(' ')
          .toLowerCase()
          .includes(query.trim().toLowerCase())
      )
    : []
  const count = catalogView ? packages.length : matches.length
  const field = useRef<HTMLInputElement>(null)
  const placeholder = catalogView ? tr('搜索名称、作者或描述') : searchHint
  const search = (
    <div className="plugin-query">
      <input
        ref={field}
        type="search"
        className="plugin-filter"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && query && !e.nativeEvent.isComposing && e.keyCode !== 229) {
            e.preventDefault()
            setQuery('')
          }
        }}
        placeholder={placeholder}
        aria-label={placeholder}
      />
      <span role="status">{tr('{0} 个结果', count)}</span>
    </div>
  )
  const empty = !count && (
    <div className="plugin-empty">
      {tr('未找到匹配的插件')}
      {(filter !== 'all' || query) && (
        <button
          className="plugin-btn"
          data-key="reset-filter"
          onClick={() => {
            setFilter('all')
            setQuery('')
            field.current?.focus()
          }}
        >
          {tr('重置筛选')}
        </button>
      )}
    </div>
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
        {['installed', 'discover', 'updates', 'runtime', 'permissions'].map((key, i) => (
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
            {[tr('已安装'), tr('发现'), tr('可用更新'), tr('运行诊断'), tr('权限中心')][i]}{' '}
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
            {tr('内置目录可离线浏览。仅在手动加载目录或下载预览时联网，请核实目录来源和作者指纹。')}
          </p>
          {!catalog.safe && (
            <>
              <div className="plugin-toolbar">
                <input
                  type="url"
                  className="plugin-filter"
                  data-key="market-url"
                  aria-label={tr('社区目录地址')}
                  disabled={busy}
                  placeholder="https://…/index.json"
                  value={source}
                  maxLength={1024}
                  onChange={(e) => {
                    setSource(e.target.value)
                    setRemote(undefined)
                    setPreview(null)
                  }}
                />
                <button
                  className="plugin-btn"
                  data-key="market-load"
                  disabled={busy || !source.trim()}
                  onClick={() =>
                    void run(async () => {
                      setPreview(null)
                      setRemote(undefined)
                      const rows = await api.marketLoad(source.trim())
                      setRemote(rows)
                      localStorage.setItem('term-manager.market.url', source.trim())
                    })
                  }
                >
                  {tr('加载社区目录')}
                </button>
                {source && (
                  <button
                    className="plugin-btn"
                    disabled={busy}
                    onClick={() => {
                      localStorage.removeItem('term-manager.market.url')
                      setSource('')
                      setRemote(undefined)
                      setPreview(null)
                      setError('')
                    }}
                  >
                    {tr('清除地址')}
                  </button>
                )}
              </div>
              {remote && (
                <p className="settings-note" data-key="market-count">
                  {tr('已加载 {0} 个社区插件', remote.length)}
                </p>
              )}
            </>
          )}
          <div className="plugin-toolbar">{search}</div>
          {listed.length > 0 && empty}
          <div className="sample-grid">
            {packages.map((p) => {
              const view = pluginLabel(p),
                installed = infos.find((info) => info.id === p.id)
              return (
                <article className="sample-tile" key={(p.online ? 'remote-' : 'sample-') + p.id}>
                  <strong>{view.name}</strong>
                  {p.online && <span className="plugin-badge">{tr('社区')}</span>}
                  <div className="plugin-meta">
                    {p.author} · {p.license} · v{p.version}
                  </div>
                  <p>{view.description}</p>
                  <button
                    data-key={(p.online ? 'remote-' : 'sample-') + p.id}
                    className="plugin-btn primary"
                    disabled={
                      busy ||
                      catalog.safe ||
                      installed?.packageDigest === p.digest ||
                      (!!installed && (!installed.packageDigest || installed.signer !== p.signer))
                    }
                    onClick={() =>
                      p.online
                        ? void run(async () => {
                            setPreview(null)
                            setPreview(await api.marketPreview(p.id, p.digest))
                          })
                        : void pick(p.id)
                    }
                  >
                    {installed?.packageDigest === p.digest
                      ? tr('已安装')
                      : p.online
                        ? tr('下载并预览')
                        : tr('查看安装预览')}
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
            {[preview.id, preview.author, 'API ' + preview.apiVersion].filter(Boolean).join(' · ')} ·{' '}
            {preview.activation === 'panel' ? tr('按需加载') : tr('启动时加载')}
          </p>
          {claims(preview).length ? <div className="preview-scopes">
            <strong>{tr('请求的权限')}</strong>
            <ul>{claims(preview).map((claim, i) => <li key={i}><bdi>{claim}</bdi></li>)}</ul>
          </div> : <p>{tr('无需额外权限')}</p>}
          {preview.previous && (
            <div className="plugin-warning">
              <PermissionChanges pkg={preview} />
              {preview.previousAuthor !== preview.author && <p>{tr('作者已更改，更新前请核对来源。')}</p>}
              <p>{tr('替换后可恢复上一个版本，插件数据不会回退。')}</p>
            </div>
          )}
          <code className="plugin-meta">SHA-256 {preview.digest}</code>
          {preview.signer ? (
            <>
              <Fingerprint signer={preview.signer} />
              <p>
                {preview.previous
                  ? tr('签名与已安装版本一致')
                  : tr('签名有效，请向发布者核对密钥指纹。首次安装将绑定此密钥。')}
              </p>
            </>
          ) : (
            <p data-key="unsigned">
              <strong>{tr('未签名')}</strong> · {tr('请仅安装可信来源的插件。作者信息由插件自行声明。')}
            </p>
          )}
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
      {(section === 'installed' || section === 'runtime' || permissions) && (
        <>
          {permissions && (
            <p className="settings-note">{tr('撤销会立即收回该插件的所有授权，部分面板将重新加载。')}</p>
          )}
          {section === 'runtime' && (
            <p className="settings-note">
              {tr('查看运行状态、启动耗时与订阅。休眠会释放脚本，重新打开时恢复加载。')}
            </p>
          )}
          <div className="plugin-toolbar">
            {search}
            {choices.map((key, i) => (
              <button
                key={key}
                className="plugin-btn"
                data-key={'filter-' + key}
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {labels[i]}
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
          {empty}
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
                {!permissions && view.description && <p className="plugin-summary">{view.description}</p>}
                <div className="plugin-meta">
                  {[
                    displayAuthor(p),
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
                {!permissions && p.signer && <Fingerprint signer={p.signer} />}
                {!permissions && live?.loadMs !== undefined && (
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
                {!permissions && (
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
                )}
                {perm && (
                  <details className="plugin-perm" open={permissions || !!perm.denied}>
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
                    <div className="plugin-actions">
                      {permissions && granted && p.requestId && (
                        <button
                          className="plugin-btn danger"
                          disabled={busy}
                          data-key="plugin-revoke"
                          onClick={() =>
                            void run(async () => {
                              await api.revokePluginPermission(p.id, p.requestId!)
                              await onChanged()
                            }, '已撤销权限')
                          }
                        >
                          {tr('撤销授权')}
                        </button>
                      )}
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
                    </div>
                  </details>
                )}
                {removing === p.id && (
                  <div className="plugin-actions">
                    <span>
                      {p.signer
                        ? tr('移除后仍保留密钥绑定和本地数据。')
                        : tr('保留本地数据，移除后需重新授权。')}
                    </span>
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
