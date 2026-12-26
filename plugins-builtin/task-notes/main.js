const tm = termManager.init('task-notes')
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
  '<h2></h2><p></p><label for="threshold"></label><input id="threshold" type="number" min="0" max="86400"><div class="row"><button id="watch" class="primary"></button><button id="clear"></button></div><output></output><div id="list"></div>'
const rows = []
let enabled = true
const field = $('#threshold')
field.value = String(tm.settings.get('seconds') ?? 10)
field.onchange = () => {
  field.value = String(Math.min(86400, Math.max(0, Math.round(+field.value || 0))))
  tm.settings.set('seconds', +field.value)
}
$('#watch').onclick = () => {
  enabled = !enabled
  render()
}
$('#clear').onclick = () => {
  rows.length = 0
  render()
}
function render() {
  $('h2').textContent = t('任务通知', 'Task alerts')
  $('p').textContent = t(
    '依赖 Shell 集成（OSC 133）。离开面板后继续监听，最多保留 30 条。',
    'Requires OSC 133 shell integration. Keeps listening in the background and retains 30 results.'
  )
  $('label').textContent = t('应用内提醒阈值（秒）', 'Show in-app alerts after (seconds)')
  $('#watch').textContent = enabled ? t('暂停', 'Pause') : t('继续', 'Resume')
  $('#clear').textContent = t('清空', 'Clear')
  $('output').textContent = rows.length ? '' : t('暂无完成记录', 'No completed commands yet')
  $('#list').replaceChildren(
    ...rows.map((r) => {
      const el = document.createElement('section')
      el.textContent = r.time + ' · ' + r.seconds + ' s · ' + t('退出码 ', 'Exit ') + r.code
      el.className = r.code ? 'warn' : ''
      return el
    })
  )
}
tm.on('task-completed', (e) => {
  if (!enabled) return
  rows.unshift({ time: new Date().toLocaleTimeString(), code: e.code, seconds: e.seconds })
  rows.length = Math.min(30, rows.length)
  if (e.seconds >= +field.value)
    void tm.notifications.show(
      t('任务完成，退出码 ', 'Task finished, exit ') + e.code + ' · ' + e.seconds + ' s'
    )
  render()
})
tm.on('language-changed', (e) => language(e.language))
tm.ui.language().then(language)
