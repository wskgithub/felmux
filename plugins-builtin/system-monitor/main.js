const tm = termManager.init('system-monitor')
const { t, el } = tm.panel.useKit(render)
const $ = (s) => document.querySelector(s)
document.body.innerHTML =
  '<header><h2></h2><span class="badge"></span></header><div id="meters"></div><output role="status"></output><small id="note"></small>'
let data,
  previous,
  timer,
  epoch = 0,
  cpu,
  failed = false
const series = [[], [], []]
const gib = (n) => (n / 1073741824).toFixed(1) + ' GiB'
function trend(values) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 300 34')
  svg.setAttribute('width', '100%')
  svg.setAttribute('height', '34')
  svg.setAttribute('preserveAspectRatio', 'none')
  svg.setAttribute('aria-hidden', 'true')
  const line = document.createElementNS(svg.namespaceURI, 'polyline')
  const points = values.map((v, i) => Math.round((300 * i) / (values.length - 1)) + ',' + (32 - v * 30))
  line.setAttribute('stroke', 'currentColor')
  line.setAttribute('stroke-width', '1.6')
  line.setAttribute('fill', 'none')
  line.setAttribute('points', points.join(' '))
  svg.append(line)
  return svg
}
function render() {
  $('h2').textContent = t('系统资源', 'System resources')
  $('header span').textContent = t('每 2 秒', '2s')
  $('#note').textContent = t('最近 30 次采样 · 隐藏时暂停', 'Last 30 samples · paused when hidden')
  const target = $('#meters')
  target.replaceChildren()
  if (failed || !data) {
    $('output').textContent = failed
      ? t('无法采样，请检查授权。稍后自动重试。', 'Check permissions. Retrying shortly.')
      : t('正在采样…', 'Sampling…')
    return
  }
  const d = data
  const details = [
    d.cores + t(' 个逻辑核心', ' logical cores'),
    gib(d.total - d.free) + ' / ' + gib(d.total),
    gib(d.diskFree) + t(' 可用', ' available')
  ]
  const names = ['CPU', t('内存', 'Memory'), t('根分区', 'Root volume')]
  series.forEach((values, i) => {
    const value = values.at(-1)
    const high = value >= 0.9
    const card = el('section')
    const head = el('div', 'split')
    head.append(
      el('strong', '', names[i]),
      el('strong', high ? 'warn' : 'positive', value == null ? '…' : Math.round(value * 100) + '%')
    )
    const meter = el('progress')
    meter.setAttribute('aria-label', names[i])
    meter.style.width = '100%'
    meter.style.accentColor = high ? 'var(--amber)' : 'var(--ink)'
    if (value != null) meter.value = value
    card.append(head, meter)
    if (values.length >= 2) {
      const graph = trend(values)
      graph.setAttribute('class', high ? 'warn' : 'positive')
      card.append(graph)
    }
    const info = el('div', 'split muted')
    info.append(details[i])
    if (high) info.append(el('span', 'badge warn', t('占用较高', 'High usage')))
    card.append(info)
    target.append(card)
  })
  $('output').textContent =
    t('平均负载', 'Load average') + '   ' + d.load.map((n) => n.toFixed(2)).join(' · ')
}
function run(active) {
  clearTimeout(timer)
  document.body.dataset.polling = String(active)
  const serial = ++epoch
  previous = undefined
  for (const values of series) values.length = 0
  cpu = undefined
  async function sample() {
    try {
      const next = await tm.insights.system()
      if (epoch !== serial) return
      data = next
      if (previous && next.ticks > previous.ticks)
        cpu = 1 - (next.idle - previous.idle) / (next.ticks - previous.ticks)
      failed = false
      previous = next
      ;[cpu, 1 - next.free / next.total, 1 - next.diskFree / next.diskTotal].forEach((value, i) => {
        if (!Number.isFinite(value)) return
        series[i].push(Math.max(0, Math.min(value, 1)))
        if (series[i].length > 30) series[i].shift()
      })
      render()
    } catch {
      if (epoch === serial) {
        failed = true
        render()
      }
    }
    if (epoch === serial) timer = setTimeout(sample, 2000)
  }
  if (active) {
    data = undefined
    render()
    sample()
  }
}
tm.on('panel-visibility', (e) => run(e.visible))
run(true)
