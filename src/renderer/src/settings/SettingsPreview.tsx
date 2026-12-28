import { tr } from '../../../shared/i18n'
import type { AppSettings, ThemeDef } from '../app/api'
import { resolveFontStack } from '../terminal/fonts'

// A read-only specimen. Mounting xterm here would allocate a renderer and register input listeners.
export function SettingsPreview({ scheme, settings }: { scheme: ThemeDef; settings: AppSettings }) {
  const colors = scheme.terminal ?? {}
  const font = { fontFamily: resolveFontStack(settings.fontFamily), fontSize: settings.fontSize }
  const prompt = <b style={{ color: colors.green }}>❯ </b>
  return (
    <>
      <section
        className="sample"
        data-setting="preview"
        aria-label={tr('终端预览')}
        style={{ backgroundColor: colors.background, color: colors.foreground }}
      >
        <div className="sample-heading">{tr('终端预览')}</div>
        <div className="sample-lines" style={font}>
          <div>{prompt}ls -F</div>
          <div>
            <b style={{ color: colors.blue }}>src/ docs/ </b>README.md
          </div>
          <div>
            {prompt}echo <span style={{ color: colors.yellow }}>"{tr('你好，世界')}"</span>
          </div>
          <div>
            {prompt}
            <span style={{ color: colors.cyan }}>~/felmux</span> git:(
            <span style={{ color: colors.yellow }}>main</span>) <i style={{ background: colors.cursor }} />
          </div>
        </div>
      </section>
      <details className="sample-detail">
        <summary>{tr('字体样张')} · Nerd Font</summary>
        <div style={font}>AaBbC 0123 中文 é 🚀 {'\ue0b0\ue0b2 \uf015 \uf07b ┌─┬─┐ └─┴─┘'}</div>
      </details>
    </>
  )
}
