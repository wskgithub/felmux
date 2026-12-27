import ReactDOM from 'react-dom/client'
import { setLanguage, type Language } from '../../shared/i18n'
import { api } from './api'
import App from './App'
import { preapplyTheme } from './theme'
import './index.css'

// React 渲染前先把上次主题写进 <html data-theme>，避免浅色用户首帧闪深色
preapplyTheme()

const root = ReactDOM.createRoot(document.getElementById('root')!)
// Keep the same React root and component identity across changes. In particular,
// no terminal, plugin iframe or active job should be recreated for a translation.
void api.startup().then((initial) => {
  function render(language: Language) {
    setLanguage(language)
    document.documentElement.lang = language
    root.render(<App language={language} initial={initial} />)
  }
  api.onLanguage(render)
  render(initial.language)
})
