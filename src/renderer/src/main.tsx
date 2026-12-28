import { prepareGraphemes } from './terminal/unicode'
import { flushSync } from 'react-dom'
import ReactDOM from 'react-dom/client'
import { setLanguage, type Language } from '../../shared/i18n'
import { api } from './app/api'
import App from './app/App'
import { preapplyTheme } from './app/theme'
import './index.css'

// React 渲染前先把上次主题写进 <html data-theme>，避免浅色用户首帧闪深色
preapplyTheme()

const root = ReactDOM.createRoot(document.getElementById('root')!)
// Keep the same React root and component identity across changes. In particular,
// no terminal, plugin iframe or active job should be recreated for a translation.
void api.startup().then(async (initial) => {
  if (initial.settings.graphemes) await prepareGraphemes()
  function render(language: Language) {
    setLanguage(language)
    document.documentElement.lang = language
    root.render(<App language={language} initial={initial} />)
  }
  api.onLanguage(render)
  // Mount a ready terminal before the first paint instead of yielding to a
  // second frame with an empty window. Later language changes stay async.
  if (initial.firstTab) flushSync(() => render(initial.language))
  else render(initial.language)
})
