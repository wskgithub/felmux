import { tr } from '../../../../shared/i18n'
import { SettingsPreview } from '../SettingsPreview'
import { useEffect, useState } from 'react'
import { type AppSettings, type ThemeDef } from '../../app/api'

import { FONT_SIZE_MIN, FONT_SIZE_MAX } from '../../../../shared/validation/settings'
import { Group, Row, ToggleRow, Note, toggleInput } from '../SettingsControls'

interface SectionProps {
  settings: AppSettings
  onChange(patch: Partial<AppSettings>): void
}

export function AppearanceSection({
  settings,
  onChange,
  themes,
  scheme,
  fonts
}: SectionProps & { themes: ThemeDef[]; scheme: ThemeDef; fonts: string[] }) {
  const [sizeDraft, setSizeDraft] = useState(String(settings.fontSize))
  useEffect(() => {
    setSizeDraft(String(settings.fontSize))
  }, [settings.fontSize])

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

  // 手改 settings.json 指定了未安装/未枚举的字体时，保证已存值在下拉里可见而不是空白
  const fontOptions =
    settings.fontFamily && !fonts.includes(settings.fontFamily) ? [settings.fontFamily, ...fonts] : fonts

  const stepSize = (delta: number) => {
    const next = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, settings.fontSize + delta))
    if (next !== settings.fontSize) onChange({ fontSize: next })
  }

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
  )
}
