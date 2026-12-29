import { tr } from '../../../shared/i18n'
import { findSettings, type SectionKey, type SettingHit } from '../../../shared/settingIndex'
import type { SaveState } from '../../../shared/settingsWriter'
import './settings.css'
import './about.css'
import smallMark from '../../../../build/mark-small.svg'
import { SshManager } from './SshManager'
import type { SshConnection } from '../../../shared/ssh'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { api, type AppSettings, type PluginInfo, type Profile, type ThemeDef } from '../app/api'
import { PluginManager } from '../plugins/PluginManager'
import { BotIcon, PackageIcon, PaletteIcon, TerminalIcon } from '../ui/ContextMenu'

import { Glyph, Group } from './SettingsControls'
import { AboutSection } from './sections/AboutSection'
import { AppearanceSection } from './sections/AppearanceSection'
import { ShortcutsSection } from './sections/ShortcutsSection'
import { TerminalSection } from './sections/TerminalSection'
import { AgentsSection, useAgentDrafts } from './sections/AgentsSection'
const NAV_ITEMS = [
  { key: 'appearance', label: '外观', icon: PaletteIcon },
  { key: 'terminal', label: '终端', icon: TerminalIcon },
  {
    key: 'shortcuts',
    label: '快捷键',
    icon: (
      <Glyph path="M4 5h16q2 0 2 2v10q0 2-2 2H4q-2 0-2-2V7q0-2 2-2zM6 9h.1m4 0h.1m4 0h.1m4 0h.1M6 12h.1m4 0h.1m4 0h.1m4 0h.1M8 15.5h8" />
    )
  },
  { key: 'agents', label: 'AI Agent', icon: BotIcon },
  { key: 'ssh', label: 'SSH 连接', icon: <Glyph path="M3 4h18v12H3zM8 20h8m-4-4v4M7 8l2 2-2 2m5 0h4" /> },
  { key: 'plugins', label: '插件', icon: PackageIcon },
  { key: 'about', label: '关于 Felmux', icon: <img alt="" src={smallMark} width={21} height={21} /> }
] as const

interface Props {
  settings: AppSettings
  scheme: ThemeDef
  saveState: SaveState
  onRetry: () => void
  onDismiss: () => void
  focusSearch: boolean
  profiles: Profile[]
  // 可选配色方案（App 持有，内建 + themes 目录自定义；设置页打开时 App 会重扫）
  themes: ThemeDef[]
  // 插件信息（App 持有，含禁用态与权限决策状态），插件节的展示数据源
  pluginInfos: PluginInfo[]
  // 打开时定位到的区块（「管理 AI Agent…」入口带出 agents）；组件随关闭卸载，
  // 状态每次打开重置，此 prop 只在挂载/变更时生效
  initialSection?: SectionKey
  initialHit?: SettingHit | null
  transfer: (patch: Partial<AppSettings>) => Promise<void>
  saveConnections: (entries: SshConnection[]) => Promise<void>
  connect: (id: string) => void
  // 插件节动作（禁用/重批权限）后的回流刷新（= App 的 refreshProfiles：重拉
  // profiles+plugins 并重挂/拆除代码帧）
  runtime: import('../plugins/pluginHost').HostSnapshot['runtime']
  onOpenPlugin: (id: string) => void
  onPluginsChanged: () => Promise<void>
  onChange: (patch: Partial<AppSettings>) => void
  onClose: () => void
}

/** 设置页（外观 → 主题/配色/字体/字号；终端 → 默认终端；AI Agent → 自发现清单与自定义；插件 → 管理），结构对齐 Windows Terminal，左侧导航便于后续扩展 */
export function SettingsPage({
  settings,
  scheme,
  saveState,
  onRetry,
  onDismiss,
  focusSearch,
  profiles,
  themes,
  pluginInfos,
  initialSection,
  initialHit,
  transfer,
  saveConnections,
  connect,
  onPluginsChanged,
  runtime,
  onOpenPlugin,
  onChange,
  onClose
}: Props) {
  const [section, setSection] = useState<SectionKey>(initialHit?.page ?? initialSection ?? 'appearance')
  const [keyProfile, setKeyProfile] = useState('')
  const [fonts, setFonts] = useState<string[]>([])
  // 切换设置分区时保留尚未完成的自定义命令。
  const drafts = useAgentDrafts({ settings, onChange })
  const rootRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const results = findSettings(query)
  const [jump, setJump] = useState<(typeof results)[number] | null>(null)

  const search = useCallback((value: string) => {
    setQuery(value)
    setSelected(0)
  }, [])

  const navigate = useCallback(
    (page: SectionKey, hit?: SettingHit) => {
      search('')
      setSection(page)
      setJump(hit ? { ...hit } : null)
      if (!hit) rootRef.current?.querySelector('.settings-panel')?.scrollTo(0, 0)
    },
    [search]
  )

  useLayoutEffect(() => {
    if (!jump) return
    const panel = rootRef.current?.querySelector<HTMLElement>('.settings-panel')
    if (!panel) return
    const selector = (key?: string) =>
      key ? panel.querySelector<HTMLElement>(`[data-setting="${key}"]`) : null
    const parent =
      jump.target === 'snapshotCount'
        ? 'autoWorkspace'
        : jump.target === 'gpuOnDemand'
          ? 'gpuRendering'
          : jump.target === 'historyDays'
            ? 'commandHistory'
            : undefined
    let target = selector(jump.target)
    if (!target || target.matches(':disabled')) target = selector(parent)
    const row = target?.closest<HTMLElement>('.settings-row') ?? target ?? panel
    row.tabIndex = -1
    row.focus({ preventScroll: true })
    if (row === panel) panel.scrollTo(0, 0)
    else row.scrollIntoView({ block: 'center' })
  }, [jump])

  useLayoutEffect(() => {
    if (query) document.getElementById('setting-hit-' + selected)?.scrollIntoView({ block: 'nearest' })
  }, [selected, query])

  useEffect(() => {
    let alive = true
    void api.listFonts().then((list) => {
      if (alive) setFonts(list)
    })
    return () => {
      alive = false
    }
  }, [])

  // 打开后立即接管键盘焦点，阻止输入进入终端。
  useLayoutEffect(() => {
    if (focusSearch) searchRef.current?.focus()
    else rootRef.current?.focus()
  }, [focusSearch])

  useEffect(() => {
    if (initialSection) navigate(initialSection)
    else if (initialHit) navigate(initialHit.page, initialHit)
  }, [initialSection, initialHit, navigate])

  return (
    <div
      className="settings"
      ref={rootRef}
      tabIndex={-1}
      data-searching={query ? '' : undefined}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.keyCode === 229 || e.defaultPrevented) return
        if (e.key === 'Escape' && query) {
          e.preventDefault()
          search('')
          searchRef.current?.focus()
        }
        if (
          e.key === '/' &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !(e.target as Element).closest('input,textarea,select,[contenteditable],#recording-shortcut')
        ) {
          e.preventDefault()
          searchRef.current?.focus()
        }
      }}
    >
      <div className="settings-header">
        <div className="settings-logo">
          <img src={smallMark} width="24" height="24" alt="" />
          Felmux
          <i />
        </div>
        <span className="settings-title">{tr('设置')}</span>
        <span className="settings-save" role="status">
          {saveState === 'saving' ? tr('保存中…') : saveState === 'saved' ? tr('已保存') : ''}
        </span>
        <button type="button" className="settings-close" onClick={onClose} title={tr('关闭 (Esc)')}>
          <Glyph path="M20 12H4m7-7-7 7 7 7" />
          {tr('返回终端')}
          <kbd>Esc</kbd>
        </button>
      </div>
      {saveState === 'error' && (
        <div role="alert" className="settings-error">
          {tr('保存失败，已还原未保存的更改。')}
          <button className="perm-btn" onClick={onRetry}>
            {tr('重试')}
          </button>
          <button className="perm-btn" onClick={onDismiss}>
            {tr('放弃更改')}
          </button>
        </div>
      )}
      <div className="settings-body">
        <nav className="settings-nav" aria-label={tr('设置')}>
          <div className="settings-find">
            <Glyph path="M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0m-2 5 6 6" />
            <input
              ref={searchRef}
              type="text"
              role="combobox"
              aria-label={tr('设置搜索')}
              placeholder={tr('设置搜索')}
              aria-expanded={!!query}
              aria-controls={query ? 'settings-matches' : undefined}
              aria-activedescendant={query && results[selected] ? 'setting-hit-' + selected : undefined}
              value={query}
              onChange={(e) => search(e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229 || !results.length) return
                if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                  e.preventDefault()
                  setSelected((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length)
                } else if (e.key === 'Enter') {
                  e.preventDefault()
                  navigate(results[selected].page, results[selected])
                }
              }}
            />
            {query ? (
              <button
                type="button"
                aria-label={tr('清空搜索')}
                onClick={() => {
                  search('')
                  searchRef.current?.focus()
                }}
              >
                ×
              </button>
            ) : (
              <kbd>/</kbd>
            )}
          </div>
          {query ? (
            <div id="settings-matches" role="listbox" aria-label={tr('搜索结果')}>
              {!results.length && <p role="status">{tr('没有匹配的设置')}</p>}
              {results.map((result, i) => (
                <button
                  key={result.target ?? result.page}
                  id={'setting-hit-' + i}
                  type="button"
                  role="option"
                  aria-selected={selected === i}
                  onClick={() => navigate(result.page, result)}
                >
                  {tr(result.label)}
                </button>
              ))}
            </div>
          ) : (
            NAV_ITEMS.map((item) => (
              <button
                type="button"
                key={item.key}
                aria-current={section === item.key ? 'page' : undefined}
                className={'settings-nav-item' + (section === item.key ? ' active' : '')}
                data-key={'nav-' + item.key}
                onClick={() => navigate(item.key)}
              >
                <span className="nav-icon" aria-hidden="true">
                  {item.icon}
                </span>
                {item.key === 'agents' ? item.label : tr(item.label)}
              </button>
            ))
          )}
          {!query && <small className="settings-version">v{__APP_VERSION__}</small>}
        </nav>
        {section === 'about' && (
          <AboutSection
            settings={settings}
            themes={themes}
            plugins={pluginInfos}
            save={transfer}
            blocked={saveState === 'saving' || saveState === 'error'}
          />
        )}
        {section === 'appearance' && (
          <AppearanceSection
            settings={settings}
            onChange={onChange}
            themes={themes}
            scheme={scheme}
            fonts={fonts}
          />
        )}
        {section === 'shortcuts' && (
          <ShortcutsSection
            settings={settings}
            onChange={onChange}
            profiles={profiles}
            keyProfile={keyProfile}
            setKeyProfile={setKeyProfile}
          />
        )}
        {section === 'terminal' && (
          <TerminalSection settings={settings} onChange={onChange} profiles={profiles} navigate={navigate} />
        )}
        {section === 'ssh' && (
          <div className="settings-panel">
            <div className="settings-content">
              <Group title={tr('SSH 连接管理')}>
                <SshManager
                  entries={settings.connections}
                  save={saveConnections}
                  connect={connect}
                  missing={profiles.some((p) => p.command === 'ssh' && p.available === false)}
                />
              </Group>
            </div>
          </div>
        )}
        {section === 'agents' && <AgentsSection settings={settings} onChange={onChange} drafts={drafts} />}
        {section === 'plugins' && (
          <div className="settings-panel">
            <div className="settings-content">
              <PluginManager
                runtime={runtime}
                onOpen={onOpenPlugin}
                infos={pluginInfos}
                onChanged={onPluginsChanged}
              />
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
