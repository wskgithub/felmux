const tm = termManager.init('log-lens')
const { t, el, feedback } = tm.panel.useKit(render)
const canWatch = tm.terminals.has('tabs') && tm.terminals.has('output')
const $ = (s) => document.querySelector(s)
document.body.innerHTML =
  '<header><h2></h2><button class="primary" id="watch"></button></header><p></p><div class="split"><input class="grow" type="search" maxlength="120"><button id="prev">↑</button><button id="next">↓</button></div><div class="tools"><button id="error"></button><button id="freeze"></button><button id="clear"></button></div><output role="status"></output><pre class="editor" tabindex="0"></pre>'
const pre = $('pre')
pre.style.height = 'max(140px, calc(100vh - 228px))'
const severe = /error|exception|fail|fatal|panic|错误|失败/i
let frozen,
  current = -1
let stop,
  watched = '',
  timer,
  errors = false,
  data = '',
  lost = 0,
  generation = 0
const search = $('input')
// Terminal output can split anywhere, even between ESC and its final byte.
// Carry only parser state between deliveries, never the payload of a title.
function textFilter() {
  let state = 'text'
  return (chunk, skipped) => {
    if (skipped) state = 'text'
    if (state === 'text' && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/.test(chunk)) return chunk
    let out = ''
    for (const ch of chunk) {
      if (ch === '\r' || ch === '\n') {
        state = 'text'
        out += ch
      } else if (state === 'string' || state === 'terminator') {
        if (ch === '\x07' || ch === '\x9c' || (state === 'terminator' && ch === '\\')) state = 'text'
        else state = ch === '\x1b' ? 'terminator' : 'string'
      } else if (ch === '\x1b') state = 'escape'
      else if (ch === '\x9b' || (state === 'escape' && ch === '[')) state = 'csi'
      else if ('\x90\x98\x9d\x9e\x9f'.includes(ch) || (state === 'escape' && 'PX]^_'.includes(ch)))
        state = 'string'
      else if (state === 'escape') {
        if (ch >= '0') state = 'text'
      } else if (state === 'csi') {
        if (ch >= '@') state = 'text'
      } else if (ch === '\t' || (ch >= ' ' && (ch < '\x7f' || ch > '\x9f'))) out += ch
    }
    return out
  }
}
function draw() {
  clearTimeout(timer)
  timer = undefined
  const lines = (frozen ?? data)
    .replace(/\r?\n$/, '')
    .split(/\r?\n/)
    .slice(-500)
  const q = search.value.toLowerCase()
  const filtered = lines.filter(
    (line) => line && (!errors || severe.test(line)) && (!q || line.toLowerCase().includes(q))
  )
  const content = document.createDocumentFragment()
  let budget = 1000
  for (const [i, line] of filtered.entries()) {
    if (i) content.append('\n')
    const row = el(
      'span',
      severe.test(line)
        ? 'negative'
        : /warn|警告/i.test(line)
          ? 'warn'
          : /success|passed|成功/i.test(line)
            ? 'positive'
            : ''
    )
    if (q && budget > 0) {
      const text = line.toLowerCase()
      let offset = 0
      for (let at = text.indexOf(q); at >= 0 && budget > 0; at = text.indexOf(q, offset)) {
        row.append(line.slice(offset, at), el('mark', '', line.slice(at, at + q.length)))
        offset = at + q.length
        budget--
      }
      row.append(line.slice(offset))
    } else row.textContent = line
    content.append(row)
  }
  pre.replaceChildren(content)
  pre.hidden = !filtered.length
  $('#prev').disabled = $('#next').disabled = !filtered.length
  if (frozen === undefined) pre.scrollTop = pre.scrollHeight
  else if (pre.children[current]) {
    const row = pre.children[current]
    row.classList.add('active-line')
    row.scrollIntoView({ block: 'nearest' })
  }
  $('output').className = filtered.length ? '' : 'empty'
  $('output').textContent =
    (filtered.length
      ? (current < 0 ? '' : current + 1 + ' / ') +
        filtered.length +
        t(' 行匹配 · 最近 500 行', ' matches · last 500 lines')
      : data
        ? t('没有匹配行', 'No matching lines')
        : stop
          ? t('等待新输出…', 'Waiting for output…')
          : t('点击观察，开始接收输出', 'Start watching to capture output')) +
    (lost ? t(' · 已截断', ' · clipped') : '')
  if (!canWatch)
    $('output').textContent = t(
      '请在插件中心授权标签和终端输出。',
      'Grant tab and output access in Plugin Center.'
    )
}
function render() {
  $('h2').textContent = t('日志观察器', 'Log Lens')
  $('p').textContent = t(
    '仅观察当前标签的新输出，隐藏即停止。',
    'Watch new tab output. Hiding stops capture.'
  )
  $('#watch').disabled = !canWatch
  $('#watch').textContent = stop ? t('停止观察', 'Stop') : t('观察当前标签', 'Watch tab')
  $('#watch').setAttribute('aria-pressed', String(!!stop))
  $('#clear').textContent = t('清空', 'Clear')
  $('#error').textContent = t('只看错误', 'Errors')
  $('#error').setAttribute('aria-pressed', String(errors))
  $('#freeze').textContent = frozen === undefined ? t('暂停滚动', 'Freeze') : t('回到最新', 'Go live')
  $('#freeze').setAttribute('aria-pressed', String(frozen !== undefined))
  $('#freeze').disabled = !data && frozen === undefined
  $('#prev').title = t('上一行', 'Previous match')
  $('#next').title = t('下一行', 'Next match')
  for (const key of ['#prev', '#next']) $(key).setAttribute('aria-label', $(key).title)
  search.placeholder = t('过滤 · Ctrl+F', 'Filter · Ctrl+F')
  search.setAttribute('aria-label', search.placeholder)
  draw()
}
function navigate(step) {
  if (!pre.childElementCount) return
  frozen ??= data
  current =
    current < 0
      ? step > 0
        ? 0
        : pre.childElementCount - 1
      : (current + step + pre.childElementCount) % pre.childElementCount
  render()
}
$('#prev').onclick = () => navigate(-1)
$('#next').onclick = () => navigate(1)
search.onkeydown = (e) => {
  if (e.key === 'Enter' && !e.isComposing) navigate(e.shiftKey ? -1 : 1)
}
$('#freeze').onclick = () => {
  frozen = frozen === undefined ? data : undefined
  current = -1
  render()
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
  const id = await tm.tabs.active().catch(() => null)
  if (attempt !== generation) return
  if (!id) return feedback(t('请检查活动标签及权限', 'Check active tab and permissions'))
  frozen = undefined
  current = -1
  watched = id
  data = ''
  lost = 0
  const text = textFilter()
  stop = tm.terminals.subscribe(id, (chunk, skipped = 0) => {
    lost += skipped
    const all = data + text(chunk, skipped)
    if (all.length > 65536) lost++
    data = all.slice(-65536)
    if (timer === undefined && frozen === undefined) timer = setTimeout(render, 100)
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
  frozen = undefined
  current = -1
  render()
}
$('#error').onclick = () => {
  current = -1
  errors = !errors
  render()
}
search.oninput = () => {
  current = -1
  draw()
}
