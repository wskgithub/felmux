import { useState, useEffect, useMemo, useSyncExternalStore } from 'react'
import { api, type AppSettings, type ThemeDef } from '../app/api'
import { settingsWriter, type SaveState } from '../../../shared/settingsWriter'
import { enableHistory } from '../commands/history'
import {
  applyUiVars,
  pickScheme,
  rememberSchemeVars,
  rememberTheme,
  resolveDark,
  subscribeScheme
} from '../app/theme'
import { emitTmEvent } from '../plugins/pluginHost'
export function usePreferences(initial: AppSettings) {
  const [{ settings, draft, saveState }, setPreferences] = useState({
    settings: initial,
    draft: initial,
    saveState: 'idle' as SaveState
  })
  const [writer] = useState(() =>
    settingsWriter(
      initial,
      (patch) => api.setSettings(patch),
      (settings, saveState, draft) => setPreferences({ settings, saveState, draft })
    )
  )
  useEffect(() => {
    enableHistory(settings.commandHistory, settings.historyDays, settings.historyExclusions)
  }, [settings.commandHistory, settings.historyDays, settings.historyExclusions])
  return { settings, draft, saveState, writer }
}
export function useWorkspaceTheme(settings: AppSettings, themeDefs: ThemeDef[]) {
  // 主题三态 → 实际深浅：显式深/浅是常量；system 跟随 prefers-color-scheme
  // （主进程 themeSource 驱动，含运行中的系统深浅切换），订阅同一通路即可全覆盖
  const theme = settings.theme
  const dark = useSyncExternalStore(subscribeScheme, () => resolveDark(theme))
  // 生效配色方案：themes 异步加载前列表为空 → pickScheme 回退内建，数据到位自然切换；
  // memo 保证无关渲染不产生新对象（下面的 [scheme] effect 靠引用相等去重）
  const scheme = useMemo(
    () => pickScheme(themeDefs, dark, settings),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [themeDefs, dark, settings.darkTheme, settings.lightTheme]
  )
  // 深浅落到 <html data-theme>（CSS 变量组挂这里），并记 localStorage 供下次启动预应用
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    rememberTheme(theme)
  }, [dark, theme])
  // 自定义配色的 UI 变量走 <html> 内联样式覆盖 :root 基线（清除即回退级联），
  // 同时缓存两侧最近生效值，供 preapplyTheme 防自定义主题首帧闪内建色
  useEffect(() => {
    applyUiVars(scheme.ui)
    rememberSchemeVars(dark, scheme)
    // 等宿主的 CSS 变量生效后再通知插件读取，包含系统深浅切换。
    emitTmEvent('scheme-changed', { schemeId: scheme.id })
  }, [scheme, dark])
  return { scheme, dark }
}
