import { tr } from '../../shared/i18n'
import { findSettings, type SectionKey, type SettingHit } from '../../shared/settingIndex'
import type { SaveState } from '../../shared/settingsWriter'
import { SettingsPreview } from './SettingsPreview'
import './styles/settings.css'
import './styles/about.css'
import { About, buildLabel } from './About'
import smallMark from '../../../build/mark-small.svg'
import { SshManager } from './SshManager'
import type { SshConnection } from '../../shared/ssh'
import { ShortcutEditor } from './ShortcutEditor'
import {
  cloneElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode
} from 'react'
import { api, type AgentEntry, type AppSettings, type PluginInfo, type Profile, type ThemeDef } from './api'
import { SCROLLBACK_MAX, SCROLLBACK_MIN } from '../../shared/types'
import { PluginManager } from './PluginManager'
import { BotIcon, PackageIcon, PaletteIcon, TerminalIcon } from './ContextMenu'

const FONT_SIZE_MIN = 8
const FONT_SIZE_MAX = 48

// 自定义 agent 命令 token 白名单：与主进程 settings.ts sanitize 的 AGENT_ARG_RE
// 同口径（输入侧即时拒形，主进程侧仍是权威校验）
const AGENT_ARG_RE = /^[A-Za-z0-9_./=,:@%+-]+$/
const AGENT_NAME_MAX = 40
const AGENT_ARGV_MAX = 8
const AGENT_ARG_MAX = 200

interface CustomDraft {
  id: string
  name: string
  cmd: string
}
interface StoredAgent {
  id: string
  name: string
  argv: string[]
}
const validStored = (d: CustomDraft): StoredAgent | null => {
  const name = d.name.trim()
  const argv = d.cmd.trim().split(/\s+/).filter(Boolean)
  if (!name || name.length > AGENT_NAME_MAX) return null
  if (!argv.length || argv.length > AGENT_ARGV_MAX) return null
  if (!argv.every((t) => t.length <= AGENT_ARG_MAX && AGENT_ARG_RE.test(t))) return null
  return { id: d.id, name, argv }
}
const storedOfDrafts = (ds: CustomDraft[]): StoredAgent[] =>
  ds.map(validStored).filter((c): c is StoredAgent => c !== null)
const sameStored = (a: StoredAgent[], b: StoredAgent[]): boolean =>
  a.length === b.length &&
  a.every((x, i) => x.id === b[i]?.id && x.name === b[i]?.name && x.argv.join(' ') === b[i]?.argv.join(' '))

function Glyph({ path }: { path: string }) {
  return (
    <svg
      aria-hidden="true"
      width="17"
      height="17"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={path} />
    </svg>
  )
}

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

// ── 设置页共用的分组、设置行与开关 ──
function Group({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="settings-group">
      <div className="settings-group-title">{title}</div>
      {children}
    </section>
  )
}

/** 设置行：左列名称 + 可选说明，右列控件 */
function Row({
  name,
  scope,
  desc,
  children
}: {
  name: ReactNode
  scope?: string
  desc?: string
  children?: ReactNode
}) {
  return (
    <div className="settings-row">
      <div className="settings-info">
        <div className="settings-name">
          {name}
          {scope && <span className="setting-scope">{scope}</span>}
        </div>
        {desc && <div className="settings-desc">{desc}</div>}
      </div>
      <div className="settings-ctrl">{children}</div>
    </div>
  )
}

/** 保持原生 checkbox 的键盘操作和焦点，label 只包裹开关本身。 */
function SettingsSwitch({
  label,
  input,
  describedBy
}: {
  label: string
  input: ReactElement<{ 'aria-label'?: string; 'aria-describedby'?: string }>
  describedBy?: string
}) {
  return (
    <label className="settings-checkbox">
      {cloneElement(input, { 'aria-label': label, 'aria-describedby': describedBy })}
      <span className="switch" aria-hidden="true" />
    </label>
  )
}

function ToggleRow({
  name,
  scope,
  desc,
  input
}: {
  name: ReactNode
  scope?: string
  desc?: string
  input: ReactElement<{ 'aria-label'?: string }>
}) {
  return (
    <Row name={name} scope={scope} desc={desc}>
      <SettingsSwitch label={String(name)} input={input} />
    </Row>
  )
}

/** 补充说明行：与控件列对齐的小字 */
function Note({ children }: { children: ReactNode }) {
  return (
    <div className="settings-note">
      <span>{children}</span>
    </div>
  )
}

/** 开关 input 工厂：data-setting 是 e2e 的驱动锚点，不可省 */
function toggleInput(settingKey: string, checked: boolean, onChange: (v: boolean) => void) {
  return (
    <input
      type="checkbox"
      data-setting={settingKey}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}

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
  saveConnections: (entries: SshConnection[]) => Promise<void>
  connect: (id: string) => void
  // 插件节动作（禁用/重批权限）后的回流刷新（= App 的 refreshProfiles：重拉
  // profiles+plugins 并重挂/拆除代码帧）
  runtime: import('./pluginHost').HostSnapshot['runtime']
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
  const personal = !!keyProfile && Object.hasOwn(settings.profileShortcuts, keyProfile)
  const [fonts, setFonts] = useState<string[]>([])
  const [sizeDraft, setSizeDraft] = useState(String(settings.fontSize))
  const [sbDraft, setSbDraft] = useState(String(settings.scrollbackLines))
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
    setSizeDraft(String(settings.fontSize))
  }, [settings.fontSize])

  useEffect(() => {
    setSbDraft(String(settings.scrollbackLines))
  }, [settings.scrollbackLines])

  useEffect(() => {
    if (initialSection) navigate(initialSection)
    else if (initialHit) navigate(initialHit.page, initialHit)
  }, [initialSection, initialHit, navigate])

  // ── AI Agent 区块 ──
  // 自定义 agent 草稿（name/cmd 展示态，提交时按空格拆 argv）。settings 变更
  // 回填仅在「草稿的有效行与设置不一致」时发生——正在编辑（含暂时非法的行）
  // 不打断、不吞草稿
  const [customDrafts, setCustomDrafts] = useState<CustomDraft[]>([])
  useEffect(() => {
    setCustomDrafts((prev) => {
      if (sameStored(storedOfDrafts(prev), settings.customAgents)) return prev
      return settings.customAgents.map((c) => ({ id: c.id, name: c.name, cmd: c.argv.join(' ') }))
    })
  }, [settings.customAgents])
  const commitCustom = () => {
    const stored = storedOfDrafts(customDrafts)
    if (!sameStored(stored, settings.customAgents)) onChange({ customAgents: stored })
  }
  const newCustomId = () => `c-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
  const removeCustom = (i: number) => {
    const kept = customDrafts.filter((_, j) => j !== i)
    setCustomDrafts(kept)
    onChange({ customAgents: storedOfDrafts(kept) })
  }

  const commitSize = () => {
    if (!sizeDraft.trim()) {
      setSizeDraft(String(settings.fontSize))
      return
    }
    const n = Math.round(Number(sizeDraft))
    const next = Number.isFinite(n) ? Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, n)) : settings.fontSize
    setSizeDraft(String(next))
    if (next !== settings.fontSize) onChange({ fontSize: next })
  }

  // 回滚行数提交（同 commitSize 手感：Enter/blur 提交、非法回退、钳制到取值域）
  const commitScrollback = () => {
    if (!sbDraft.trim()) {
      setSbDraft(String(settings.scrollbackLines))
      return
    }
    const n = Math.round(Number(sbDraft))
    const next = Number.isFinite(n)
      ? Math.min(SCROLLBACK_MAX, Math.max(SCROLLBACK_MIN, n))
      : settings.scrollbackLines
    setSbDraft(String(next))
    if (next !== settings.scrollbackLines) onChange({ scrollbackLines: next })
  }

  const stepScrollback = (delta: number) => {
    const next = Math.min(SCROLLBACK_MAX, Math.max(SCROLLBACK_MIN, settings.scrollbackLines + delta))
    if (next !== settings.scrollbackLines) onChange({ scrollbackLines: next })
  }

  // 手改 settings.json 指定了未安装/未枚举的字体时，保证已存值在下拉里可见而不是空白
  const fontOptions =
    settings.fontFamily && !fonts.includes(settings.fontFamily) ? [settings.fontFamily, ...fonts] : fonts

  const stepSize = (delta: number) => {
    const next = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, settings.fontSize + delta))
    if (next !== settings.fontSize) onChange({ fontSize: next })
  }

  // 未安装的 shell 不能选为默认（选了 + 也只会回退开菜单），置灰防误选；
  // 手改 settings.json 指向已删除的 profile 时，补一个同名项保证已存值可见
  const profileOptions =
    settings.defaultProfileId && !profiles.some((p) => p.id === settings.defaultProfileId)
      ? [
          { id: settings.defaultProfileId, name: settings.defaultProfileId, available: false } as Profile,
          ...profiles
        ]
      : profiles

  // 配色下拉按方案 type 过滤；存值指向已删除的主题文件时补一项占位（实际生效
  // 的是 pickScheme 的内建回退，占位只为让已存值可见不空白）
  const schemeName = (t: ThemeDef) =>
    t.id === 'builtin/felmux/nightfall'
      ? tr('夜航')
      : t.id === 'builtin/felmux/daybreak'
        ? tr('晨光')
        : t.name
  const schemeOptions = (type: 'dark' | 'light', selected: string): ThemeDef[] => {
    const list = themes.filter((t) => t.type === type)
    return list.some((t) => t.id === selected)
      ? list
      : [{ id: selected, name: tr('{0}（未找到，已回退内建）', selected), type, builtin: false }, ...list]
  }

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
          <About>
            <Group title={tr('版本与诊断')}>
              <Row name={tr('版本 · 源码版本 · 构建时间')}>
                <small data-setting="build">{buildLabel()}</small>
              </Row>
              <Row
                name={tr('导出诊断信息')}
                desc={tr('含构建版本、运行环境与窗格统计，不包含命令、目录、终端内容或环境变量列表。')}
              >
                <button
                  data-setting="diagnostics"
                  className="perm-btn"
                  onClick={async () => {
                    const data = await api.diagnostics()
                    const a = document.createElement('a')
                    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
                    a.download = 'felmux-diagnostics.json'
                    a.click()
                    setTimeout(() => URL.revokeObjectURL(a.href), 5000)
                  }}
                >
                  {tr('导出 JSON')}
                </button>
              </Row>
            </Group>
          </About>
        )}
        {section === 'appearance' && (
          <div className="settings-panel">
            <div className="settings-content">
              <h2>{tr('外观')}</h2>
              <SettingsPreview scheme={scheme} settings={settings} />
              <Group title={tr('主题与配色')}>
                <Row name={tr('主题')} desc={tr('跟随系统时随系统深色模式自动切换')}>
                  <div className="settings-modes" data-setting="theme" role="group" aria-label={tr('主题')}>
                    {(['dark', 'light', 'system'] as const).map((mode) => (
                      <button
                        type="button"
                        key={mode}
                        data-mode={mode}
                        aria-pressed={settings.theme === mode}
                        onClick={() => onChange({ theme: mode })}
                      >
                        {tr(mode === 'dark' ? '深色' : mode === 'light' ? '浅色' : '跟随系统')}
                      </button>
                    ))}
                  </div>
                </Row>
                <Row name={tr('界面语言')}>
                  <select
                    className="settings-select"
                    data-setting="language"
                    aria-label={tr('界面语言')}
                    value={settings.language}
                    onChange={(e) => onChange({ language: e.target.value as AppSettings['language'] })}
                  >
                    <option value="system">{tr('跟随系统')}</option>
                    <option value="zh-CN" lang="zh-CN">
                      简体中文
                    </option>
                    <option value="en" lang="en">
                      English
                    </option>
                  </select>
                </Row>
                <Row name={tr('深色配色')} desc={tr('深色模式使用的配色')}>
                  <select
                    className="settings-select"
                    data-setting="darkTheme"
                    aria-label={tr('深色配色')}
                    value={settings.darkTheme}
                    onChange={(e) => onChange({ darkTheme: e.target.value })}
                  >
                    {schemeOptions('dark', settings.darkTheme).map((t) => (
                      <option key={t.id} value={t.id}>
                        {schemeName(t)}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row name={tr('浅色配色')} desc={tr('浅色模式使用的配色')}>
                  <select
                    className="settings-select"
                    data-setting="lightTheme"
                    aria-label={tr('浅色配色')}
                    value={settings.lightTheme}
                    onChange={(e) => onChange({ lightTheme: e.target.value })}
                  >
                    {schemeOptions('light', settings.lightTheme).map((t) => (
                      <option key={t.id} value={t.id}>
                        {schemeName(t)}
                      </option>
                    ))}
                  </select>
                </Row>
                <Note>
                  {tr('自定义主题目录')} · <code>~/.config/term-manager/themes/</code>
                </Note>
              </Group>
              <Group title={tr('字体与字号')}>
                <Row name={tr('字体')}>
                  <select
                    className="settings-select"
                    data-setting="fontFamily"
                    aria-label={tr('字体')}
                    value={settings.fontFamily}
                    onChange={(e) => onChange({ fontFamily: e.target.value })}
                  >
                    <option value="">{tr('自动（Nerd Font 优先）')}</option>
                    {fontOptions.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row name={tr('字号')} desc={tr('像素（{0}–{1}）', FONT_SIZE_MIN, FONT_SIZE_MAX)}>
                  <div className="stepper">
                    <button
                      onClick={() => stepSize(-1)}
                      disabled={settings.fontSize <= FONT_SIZE_MIN}
                      title={tr('减小')}
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={FONT_SIZE_MIN}
                      max={FONT_SIZE_MAX}
                      data-setting="fontSize"
                      aria-label={tr('字号')}
                      value={sizeDraft}
                      onChange={(e) => setSizeDraft(e.target.value)}
                      onBlur={commitSize}
                      onKeyDown={(e) => {
                        // Enter 和点击其他控件共用一次失焦提交。
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.currentTarget.blur()
                        }
                      }}
                    />
                    <button
                      onClick={() => stepSize(1)}
                      disabled={settings.fontSize >= FONT_SIZE_MAX}
                      title={tr('增大')}
                    >
                      +
                    </button>
                  </div>
                </Row>
              </Group>
              <Group title={tr('布局')}>
                <ToggleRow
                  name={tr('分组侧栏')}
                  desc={tr('左侧显示「组 → 标签」树形面板并隐藏顶部标签栏，适合大量标签时导航与管理')}
                  input={toggleInput('sidebarVisible', settings.sidebarVisible, (v) =>
                    onChange({ sidebarVisible: v })
                  )}
                />
                <Note>{tr('随时可用 Ctrl+Shift+B 或标签栏左缘按钮切换，开关状态跨重启保留')}</Note>
              </Group>
            </div>
          </div>
        )}
        {section === 'shortcuts' && (
          <div className="settings-panel">
            <div className="settings-content">
              <Group title={tr('快捷键')}>
                <select
                  className="settings-select"
                  aria-label={tr('快捷键适用范围')}
                  value={keyProfile}
                  onChange={(e) => setKeyProfile(e.target.value)}
                >
                  <option value="">{tr('全局快捷键')}</option>
                  {profiles.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                {keyProfile && (
                  <label>
                    <input
                      type="checkbox"
                      checked={personal}
                      onChange={() => {
                        const keys = { ...settings.profileShortcuts }
                        if (personal) delete keys[keyProfile]
                        else keys[keyProfile] = { ...settings.shortcuts }
                        onChange({ profileShortcuts: keys })
                      }}
                    />
                    {tr('使用独立快捷键（开启时复制全局配置，关闭后恢复跟随）')}
                  </label>
                )}
                {(!keyProfile || personal) && (
                  <ShortcutEditor
                    key={keyProfile}
                    keys={personal ? settings.profileShortcuts[keyProfile] : settings.shortcuts}
                    update={(shortcuts) =>
                      onChange(
                        personal
                          ? { profileShortcuts: { ...settings.profileShortcuts, [keyProfile]: shortcuts } }
                          : { shortcuts }
                      )
                    }
                  />
                )}
              </Group>
            </div>
          </div>
        )}
        {section === 'terminal' && (
          <div className="settings-panel">
            <div className="settings-content">
              <h2>{tr('终端')}</h2>
              <Group title={tr('会话与默认终端')}>
                <Row name={tr('默认终端')} scope={tr('新建标签生效')}>
                  <select
                    className="settings-select"
                    data-setting="defaultProfileId"
                    aria-label={tr('默认终端')}
                    value={settings.defaultProfileId}
                    onChange={(e) => onChange({ defaultProfileId: e.target.value })}
                  >
                    <option value="">{tr('未设置')}</option>
                    {profileOptions.map((p) => (
                      <option key={p.id} value={p.id} disabled={p.available === false}>
                        {p.name}
                        {p.available === false ? tr('（未安装）') : ''}
                      </option>
                    ))}
                  </select>
                </Row>
                <Note>
                  {tr('设置后点击 + 直接以此新建标签页，+ 旁的箭头仍可选择其他 shell；未设置时 + 打开菜单')}
                </Note>
                <ToggleRow
                  name={tr('退出时保留会话')}
                  desc={tr(
                    '关闭正在运行的终端前先询问：移到后台继续跑，或直接结束。空闲终端关闭时直接退出。从新建菜单的「后台终端」可以恢复或结束'
                  )}
                  input={toggleInput('keepSessionOnExit', settings.keepSessionOnExit, (v) =>
                    onChange({ keepSessionOnExit: v })
                  )}
                />
                <Note>
                  {tr(
                    '关闭此选项后，关标签和关窗口不再询问。关闭分屏和使用退出快捷键时仍会检查运行中的任务。'
                  )}
                </Note>
              </Group>
              <Group title={tr('回滚历史')}>
                <Row
                  name={tr('回滚行数')}
                  desc={tr('行（{0}–{1}，默认 2000）', SCROLLBACK_MIN, SCROLLBACK_MAX)}
                >
                  <div className="stepper">
                    <button
                      onClick={() => stepScrollback(-100)}
                      disabled={settings.scrollbackLines <= SCROLLBACK_MIN}
                      title={tr('减小')}
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={SCROLLBACK_MIN}
                      max={SCROLLBACK_MAX}
                      step={100}
                      data-setting="scrollbackLines"
                      aria-label={tr('回滚行数')}
                      value={sbDraft}
                      onChange={(e) => setSbDraft(e.target.value)}
                      onBlur={commitScrollback}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                          e.currentTarget.blur()
                        }
                      }}
                    />
                    <button
                      onClick={() => stepScrollback(100)}
                      disabled={settings.scrollbackLines >= SCROLLBACK_MAX}
                      title={tr('增大')}
                    >
                      +
                    </button>
                  </div>
                </Row>
                <Note>
                  {tr(
                    '单个终端可向上翻看的最大行数，默认 2000。修改对新标签完整生效；已开标签的 tmux 侧历史容量在创建时即固定（tmux 语义），仅当前显示缓冲即时跟随新值。上限越大内存占用越高（历史驻留在 tmux 服务端进程），100 万为刻意设防的上界'
                  )}
                </Note>
                <Row
                  name={tr('窗口回滚总行数')}
                  desc={tr(
                    '仅限制前台所有 xterm 缓冲，按窗格均分。新增窗格可能裁掉旧行。tmux 仍使用单窗格上限。'
                  )}
                >
                  <select
                    className="settings-select"
                    data-setting="scrollbackBudget"
                    aria-label={tr('窗口回滚总行数')}
                    value={settings.scrollbackBudget}
                    onChange={(e) => onChange({ scrollbackBudget: Number(e.target.value) })}
                  >
                    {[0, 20000, 50000, 100000, 200000].map((n) => (
                      <option key={n} value={n}>
                        {n || tr('不限')}
                      </option>
                    ))}
                  </select>
                </Row>
                <ToggleRow
                  name={tr('优先保留当前标签的回滚')}
                  desc={tr('设置总行数上限后，活跃窗格权重加倍。切换标签可能裁掉旧行。')}
                  input={toggleInput('preferActive', settings.preferActive, (v) =>
                    onChange({ preferActive: v })
                  )}
                />
              </Group>
              <Group title={tr('内存与休眠')}>
                <Row
                  name={tr('空闲标签休眠')}
                  desc={tr(
                    '保留进程。固定、分组、运行任务、有选区或命令标记、回看历史的标签保持唤醒。内存紧张模式仅在可用内存低于 10% 时休眠已空闲一分钟的标签。'
                  )}
                >
                  <select
                    className="settings-select"
                    data-setting="idleMinutes"
                    aria-label={tr('空闲标签休眠')}
                    value={settings.idleMinutes}
                    onChange={(e) => onChange({ idleMinutes: Number(e.target.value) })}
                  >
                    <option value={-1}>{tr('仅在内存紧张时')}</option>
                    {[0, 1, 5, 15, 30].map((m) => (
                      <option key={m} value={m}>
                        {m ? tr('{0} 分钟', m) : tr('从不休眠')}
                      </option>
                    ))}
                  </select>
                </Row>
              </Group>
              <Group title={tr('输入与粘贴')}>
                <ToggleRow
                  name={tr('粘贴多行或长文本前预览')}
                  desc={tr('包含换行或超过 4096 字符时确认。广播到多个终端时始终确认。')}
                  input={toggleInput('confirmMultiline', settings.confirmMultiline, (v) =>
                    onChange({ confirmMultiline: v })
                  )}
                />
                <ToggleRow
                  name={tr('Shift+Enter 发送 CSI u')}
                  desc={tr('给支持该编码的命令行工具发送独立换行键。普通 Shell 建议关闭。')}
                  input={toggleInput('shiftEnterCsi', settings.shiftEnterCsi, (v) =>
                    onChange({ shiftEnterCsi: v })
                  )}
                />
              </Group>
              <Group title={tr('命令与历史')}>
                <ToggleRow
                  name={tr('Shell 命令标记')}
                  scope={tr('新建 Shell 生效')}
                  desc={tr(
                    '为新建的 Bash、Zsh 和 Fish 提供耗时、退出码和命令跳转。已有 Shell 配置可能覆盖标记。'
                  )}
                  input={toggleInput('shellIntegration', settings.shellIntegration, (v) =>
                    onChange({ shellIntegration: v })
                  )}
                />
                <ToggleRow
                  name={tr('跨终端命令历史')}
                  desc={tr(
                    '为新建 Bash、Zsh 和 Fish 启用标记。近期命令默认仅存内存，关闭即清空。手动收藏以明文保存在本机。'
                  )}
                  input={toggleInput('commandHistory', settings.commandHistory, (v) =>
                    onChange({ commandHistory: v })
                  )}
                />
                <Row
                  name={tr('近期命令保留')}
                  desc={tr('落盘为本机明文。清空或改回仅内存会删除本机保存的近期命令。')}
                >
                  <select
                    className="settings-select"
                    data-setting="historyDays"
                    aria-label={tr('近期命令保留')}
                    disabled={!settings.commandHistory}
                    value={settings.historyDays}
                    onChange={(e) => onChange({ historyDays: Number(e.target.value) })}
                  >
                    {[0, 1, 7, 30].map((n) => (
                      <option key={n} value={n}>
                        {n ? tr('{0} 天', n) : tr('仅内存')}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row
                  name={tr('排除命令')}
                  desc={tr('用逗号分隔关键词。也会跳过前导空格和常见密钥参数，仍请避免输入敏感信息。')}
                >
                  <input
                    className="settings-text"
                    data-setting="historyExclusions"
                    aria-label={tr('排除命令')}
                    maxLength={512}
                    value={settings.historyExclusions}
                    onChange={(e) => onChange({ historyExclusions: e.target.value })}
                  />
                </Row>
              </Group>
              <Group title={tr('工作区与任务')}>
                <ToggleRow
                  name={tr('定时保存工作区')}
                  desc={tr(
                    '每分钟将路径和布局以明文保存在本机，仅在布局或路径变化时增加版本。关闭即删除自动快照。不会记录启动命令。'
                  )}
                  input={toggleInput('autoWorkspace', settings.autoWorkspace, (v) =>
                    onChange({ autoWorkspace: v })
                  )}
                />
                {settings.autoWorkspace && (
                  <Row name={tr('自动快照数量')} desc={tr('达到上限时移除最早的版本。')}>
                    <select
                      className="settings-select"
                      data-setting="snapshotCount"
                      aria-label={tr('自动快照数量')}
                      value={settings.snapshotCount}
                      onChange={(e) => onChange({ snapshotCount: Number(e.target.value) })}
                    >
                      {[2, 5, 10].map((n) => (
                        <option key={n} value={n}>
                          {n}
                          {tr(' 份')}
                        </option>
                      ))}
                    </select>
                  </Row>
                )}
                <ToggleRow
                  name={tr('标签悬停预览')}
                  desc={tr('悬停后显示当前分屏末尾的文本，可能包含敏感内容。')}
                  input={toggleInput('tabPreview', settings.tabPreview, (v) => onChange({ tabPreview: v }))}
                />
                <ToggleRow
                  name={tr('任务完成通知')}
                  desc={tr('窗口失焦、标签未激活或移入后台时，为运行至少 10 秒的 OSC 133 命令发送完成通知。')}
                  input={toggleInput('taskNotifications', settings.taskNotifications, (v) =>
                    onChange({ taskNotifications: v })
                  )}
                />
              </Group>
              <Group title={tr('终端状态栏')}>
                <ToggleRow
                  name={tr('显示终端状态栏')}
                  desc={tr('显示当前窗格的信息。插件提供的状态项独立显示。')}
                  input={toggleInput('statusBar', settings.statusBar, (v) => onChange({ statusBar: v }))}
                />
                <ToggleRow
                  name={tr('工作目录')}
                  desc={tr('点击目录可复制完整路径。')}
                  input={toggleInput('statusDirectory', settings.statusDirectory, (v) =>
                    onChange({ statusDirectory: v })
                  )}
                />
                <ToggleRow
                  name={tr('Git 分支')}
                  desc={tr('在本地仓库中显示当前分支或提交短哈希。')}
                  input={toggleInput('statusGit', settings.statusGit, (v) => onChange({ statusGit: v }))}
                />
                <ToggleRow
                  name={tr('任务状态')}
                  desc={tr('显示前台进程。开启 Shell 命令标记后可查看退出码和耗时。')}
                  input={toggleInput('statusTask', settings.statusTask, (v) => onChange({ statusTask: v }))}
                />
              </Group>
              <Group title={tr('组内广播')}>
                <ToggleRow
                  name={tr('广播输入到全组')}
                  desc={tr(
                    '开启后组头出现广播开关：广播中的组，任一标签的键盘输入会同时发往组内全部终端，粘贴需确认'
                  )}
                  input={toggleInput('groupBroadcast', settings.groupBroadcast, (v) =>
                    onChange({ groupBroadcast: v })
                  )}
                />
                <Note>
                  {tr('广播态不跨退出保留（重启即复位）。多终端同步输入密码或删除类命令前请先确认键盘落点')}
                </Note>
              </Group>
              <Group title={tr('渲染')}>
                <ToggleRow
                  name={tr('Unicode 15 组合字符（实验性）')}
                  desc={tr('合并组合 Emoji。若远端程序光标错位，可切回 Unicode 11。切换仅影响新输出。')}
                  input={toggleInput('graphemes', settings.graphemes, (v) => onChange({ graphemes: v }))}
                />
                <ToggleRow
                  name={tr('GPU 渲染（WebGL）')}
                  scope={tr('即时生效')}
                  desc={tr('终端用 WebGL 加速绘制，滚动与高频输出的流畅度更好；即时生效，无需重开标签')}
                  input={toggleInput('gpuRendering', settings.gpuRendering, (v) =>
                    onChange({ gpuRendering: v })
                  )}
                />
                {settings.gpuRendering && (
                  <ToggleRow
                    name={tr('按需启用 GPU')}
                    desc={tr(
                      '普通提示符使用轻量渲染。滚动回看、快速输出或进入全屏终端时启用 WebGL。关闭此项可在打开标签时启用加速。'
                    )}
                    input={toggleInput('gpuOnDemand', settings.gpuOnDemand, (v) =>
                      onChange({ gpuOnDemand: v })
                    )}
                  />
                )}
                <Note>
                  {tr(
                    '不可用（驱动不支持/被禁用）或运行中图形上下文丢失时自动回退常规 DOM 渲染，功能不受影响；关闭则一律 DOM 渲染'
                  )}
                </Note>
              </Group>
              <Group title={tr('剪贴板')}>
                <ToggleRow
                  name={tr('终端程序写剪贴板（OSC 52）')}
                  desc={tr(
                    '允许终端内程序（含 ssh 远端经转发到达的序列）把文本写入系统剪贴板——ssh 远程复制的主通路；即时生效'
                  )}
                  input={toggleInput('osc52Copy', settings.osc52Copy, (v) => onChange({ osc52Copy: v }))}
                />
                <Note>{tr('单次上限 1 MiB；读取剪贴板（OSC 52 查询）一律不响应，剪贴板内容不外流')}</Note>
              </Group>
              <button className="perm-btn" onClick={() => navigate('about')}>
                {tr('版本与诊断')} →
              </button>
            </div>
          </div>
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
        {section === 'agents' && (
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
                      aria-label={tr('添加自定义 Agent')}
                      onClick={() =>
                        setCustomDrafts((ds) => [...ds, { id: newCustomId(), name: '', cmd: '' }])
                      }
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
                        setCustomDrafts((ds) =>
                          ds.map((x, j) => (j === i ? { ...x, name: e.target.value } : x))
                        )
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
                        setCustomDrafts((ds) =>
                          ds.map((x, j) => (j === i ? { ...x, cmd: e.target.value } : x))
                        )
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
        )}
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
