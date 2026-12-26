const tm = termManager.init('git-workbench')
tm.panel.useTheme()
const $ = (s) => document.querySelector(s)
let en = false
const t = (zh, english) => (en ? english : zh)
function language(value) {
  en = value === 'en'
  document.documentElement.lang = value
  render()
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') tm.panel.close()
})
document.body.innerHTML =
  '<div class="row"><h2>Git</h2><button id="refresh" class="primary"></button></div><small></small><div class="row"><button id="status"></button><button id="history"></button><button id="diff"></button></div><section><pre></pre></section>'
let view = 'status',
  snapshot,
  busy = false,
  error = false
function render() {
  $('#refresh').textContent = t('刷新', 'Refresh')
  $('#refresh').disabled = busy
  $('small').textContent = t(
    '切换目录后刷新。差异与 HEAD 比较，不含未跟踪文件。',
    'Refresh after changing directories. Diff against HEAD excludes untracked files.'
  )
  const names = { status: t('工作区', 'Status'), history: t('提交', 'History'), diff: t('差异', 'Diff') }
  for (const [key, name] of Object.entries(names)) {
    const btn = $('#' + key)
    btn.textContent = name
    btn.setAttribute('aria-pressed', String(view === key))
    btn.onclick = () => {
      view = key
      render()
    }
  }
  $('pre').textContent = busy
    ? t('正在读取…', 'Reading…')
    : error
      ? t(
          '无法读取。请确认当前终端位于 Git 仓库内，已安装 Git 并已授权。',
          'Check the active repository, Git installation and permission.'
        )
      : snapshot?.[view] || t('没有记录', 'No entries')
}
async function refresh() {
  if (busy) return
  busy = true
  error = false
  render()
  try {
    snapshot = await tm.insights.git()
  } catch {
    error = true
    snapshot = undefined
  } finally {
    busy = false
    render()
  }
}
$('#refresh').onclick = refresh
tm.on('panel-visibility', (e) => {
  if (e.visible) refresh()
})
refresh()
tm.on('language-changed', (e) => language(e.language))
tm.ui.language().then(language)
