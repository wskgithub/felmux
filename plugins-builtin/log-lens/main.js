const tm = termManager.init('log-lens')
tm.panel.useTheme()
const $ = (selector) => document.querySelector(selector)
let en = false
const t = (zh, english) => (en ? english : zh)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') tm.panel.close()
})
document.body.innerHTML =
  '<h2></h2><p></p><div class="row"><button class="primary" id="watch"></button><button id="clear"></button></div><div class="row"><input type="search" maxlength="120"><button id="error"></button></div><output role="status"></output><pre></pre>'
let stop,
  watched = '',
  timer,
  errors = false,
  data = '',
  lost = 0,
  generation = 0
const search = $('input')
function draw() {
  timer = undefined
  const lines = data.split(/\r?\n/).slice(-500)
  const q = search.value.toLowerCase()
  const filtered = lines.filter(
    (line) =>
      line &&
      (!errors || /error|exception|fail|fatal|panic|错误|失败/i.test(line)) &&
      line.toLowerCase().includes(q)
  )
  $('pre').textContent = filtered.join('\n')
  $('output').textContent =
    filtered.length +
    t(' 行匹配 · 最近 500 行', ' matches · latest 500 lines') +
    (lost ? ' · ' + t('已截断', 'clipped') : '')
}
function render() {
  $('h2').textContent = t('日志观察器', 'Log Lens')
  $('p').textContent = t(
    '仅观察启动后当前标签的新输出。隐藏面板即停止。',
    'Watch new output from the current tab. Hiding this panel stops capture.'
  )
  $('#watch').textContent = stop ? t('停止观察', 'Stop') : t('观察当前标签', 'Watch tab')
  $('#watch').setAttribute('aria-pressed', String(!!stop))
  $('#clear').textContent = t('清空', 'Clear')
  $('#error').textContent = t('只看错误', 'Errors')
  $('#error').setAttribute('aria-pressed', String(errors))
  search.placeholder = t('按关键词过滤', 'Filter text')
  search.setAttribute('aria-label', search.placeholder)
  draw()
}
function pause() {
  generation++
  if (stop) stop()
  stop = undefined
  watched = ''
  clearTimeout(timer)
  render()
}
$('#watch').onclick = async () => {
  if (stop) {
    pause()
    return
  }
  const attempt = ++generation
  const id = await tm.tabs.active()
  if (!id || attempt !== generation) return
  watched = id
  data = ''
  lost = 0
  stop = tm.terminals.subscribe(id, (chunk, skipped = 0) => {
    lost += skipped
    const all =
      data + chunk.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')
    if (all.length > 65536) lost++
    data = all.slice(-65536)
    if (timer === undefined) timer = setTimeout(draw, 100)
  })
  render()
}
tm.on('panel-visibility', ({ visible }) => {
  if (!visible) pause()
})
tm.on('tab-closed', ({ id }) => {
  if (id === watched) pause()
})
$('#clear').onclick = () => {
  data = ''
  lost = 0
  draw()
}
$('#error').onclick = () => {
  errors = !errors
  render()
}
search.oninput = draw

function language(lang) {
  en = lang === 'en'
  document.documentElement.lang = lang
  render()
}
tm.on('language-changed', (e) => language(e.language))
tm.ui.language().then(language)
