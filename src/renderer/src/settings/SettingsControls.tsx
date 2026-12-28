import { cloneElement, type ReactElement, type ReactNode } from 'react'
export function Glyph({ path }: { path: string }) {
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

// ── 设置页共用的分组、设置行与开关 ──
export function Group({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <section className="settings-group">
      <div className="settings-group-title">{title}</div>
      {children}
    </section>
  )
}

/** 设置行：左列名称 + 可选说明，右列控件 */
export function Row({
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
export function SettingsSwitch({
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

export function ToggleRow({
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
export function Note({ children }: { children: ReactNode }) {
  return (
    <div className="settings-note">
      <span>{children}</span>
    </div>
  )
}

/** 开关 input 工厂：data-setting 是 e2e 的驱动锚点，不可省 */
export function toggleInput(settingKey: string, checked: boolean, onChange: (v: boolean) => void) {
  return (
    <input
      type="checkbox"
      data-setting={settingKey}
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
  )
}
