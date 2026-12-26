const tm = termManager.init('system-monitor')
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
document.body.innerHTML = '<h2></h2><p></p><div id="meters"></div><output></output>'
let data,
  previous,
  timer,
  epoch = 0,
  cpu
const gib = (n) => (n / 1073741824).toFixed(1) + ' GiB'
function render() {
  $('h2').textContent = t('系统资源', 'System resources')
  $('p').textContent = t('每 2 秒采样一次 · 隐藏时暂停', '2 second samples · pauses when hidden')
  const target = $('#meters')
  target.replaceChildren()
  if (!data) return
  const d = data
  for (const [title, value, detail] of [
    ['CPU', cpu, d.cores + t(' 个逻辑核心', ' logical cores')],
    [t('内存', 'Memory'), 1 - d.free / d.total, gib(d.total - d.free) + ' / ' + gib(d.total)],
    [t('根分区', 'Root volume'), 1 - d.diskFree / d.diskTotal, gib(d.diskFree) + t(' 可用', ' available')]
  ]) {
    const card = document.createElement('section')
    const label = document.createElement('strong')
    label.textContent = title + '   ' + (value == null ? '…' : Math.round(value * 100) + '%')
    const meter = document.createElement('progress')
    meter.style.width = '100%'
    meter.style.accentColor = 'var(--accent)'
    if (value != null) meter.value = value
    const small = document.createElement('small')
    small.textContent = detail
    card.append(label, meter, small)
    target.append(card)
  }
  $('output').textContent =
    t('平均负载', 'Load average') + '   ' + d.load.map((n) => n.toFixed(2)).join(' · ')
}
function run(active) {
  clearTimeout(timer)
  document.body.dataset.polling = String(active)
  const serial = ++epoch
  previous = undefined
  cpu = undefined
  async function sample() {
    try {
      const next = await tm.insights.system()
      if (epoch !== serial) return
      data = next
      if (previous && next.ticks > previous.ticks)
        cpu = 1 - (next.idle - previous.idle) / (next.ticks - previous.ticks)
      previous = next
      render()
    } catch {
      if (epoch === serial)
        $('output').textContent = t('无法获取数据，请检查授权。', 'Unavailable. Check permissions.')
    }
    if (epoch === serial) timer = setTimeout(sample, 2000)
  }
  if (active) sample()
}
tm.on('panel-visibility', (e) => run(e.visible))
run(true)
tm.on('language-changed', (e) => language(e.language))
tm.ui.language().then(language)
