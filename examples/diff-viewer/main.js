import { compare } from './compare.mjs'
const tm = termManager.init('diff-viewer')
tm.panel.useTheme()
let en = false
const t = (zh, eng) => (en ? eng : zh)
const $ = (s) => document.querySelector(s)
const css = document.createElement('link')
css.rel = 'stylesheet'
css.href = './style.css'
document.head.appendChild(css)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('input').value) tm.panel.close()
})
function language(lang) {
  en = lang === 'en'
  document.documentElement.lang = lang
  render()
}
function start() {
  tm.on('language-changed', (e) => language(e.language))
  tm.ui.language().then(language)
}
document.body.innerHTML =
  '<h2></h2><div class="row"><button id="a"></button><button id="b"></button></div><small></small><output role="status"></output><section hidden><div class="row"><input type="search" maxlength="120"><button id="changes"></button></div><p></p><main></main><footer><button id="prev">◀</button><span></span><button id="next">▶</button></footer></section>'
const pair = []
let result,
  page = 0,
  changed = true,
  error = false
const size = 100
function render() {
  $('h2').textContent = t('差异查看器', 'Diff Viewer')
  $('#a').textContent = t('原文件', 'Before') + ' · ' + (pair[0]?.name || '…')
  $('#b').textContent = t('新文件', 'After') + ' · ' + (pair[1]?.name || '…')
  $('small').textContent = t(
    '选择两个文本。单文件上限 52 万字符、1.2 万行。忽略 CRLF 差异。',
    'Choose two files. Up to 524,288 characters and 12,000 lines each. CRLF normalized.'
  )
  $('output').textContent = error
    ? t('请检查文件权限、编码和大小。', 'Check permission, encoding and size.')
    : ''
  $('section').hidden = !result
  if (!result) return
  const { rows, coarse } = result
  const added = rows.filter((x) => x.kind === 'add').length,
    deleted = rows.filter((x) => x.kind === 'del').length
  $('input').placeholder = t('筛选行', 'Filter lines')
  $('#changes').textContent = changed ? t('全部行', 'All lines') : t('仅差异', 'Changes only')
  const query = $('input').value.toLowerCase()
  const hits = rows.filter((x) => (!changed || x.kind !== 'same') && x.text.toLowerCase().includes(query))
  $('p').textContent =
    (added + deleted ? '+' + added + '  −' + deleted : t('文件相同', 'Identical')) +
    (coarse ? t(' · 大段差异按整块展示', ' · Large change shown as a block') : '')
  $('main').replaceChildren(
    ...hits.slice(page * size, (page + 1) * size).map((r) => {
      const row = document.createElement('div')
      row.className = r.kind
      const pos = document.createElement('b')
      pos.textContent =
        String(r.left || '').padStart(5) +
        ' ' +
        String(r.right || '').padStart(5) +
        (r.kind === 'del' ? ' − ' : r.kind === 'add' ? ' + ' : '   ')
      row.append(pos, r.text.endsWith('\n') ? r.text.slice(0, -1) : r.text + ' ↵∅')
      return row
    })
  )
  $('#prev').disabled = !page
  $('#next').disabled = (page + 1) * size >= hits.length
  $('footer span').textContent = hits.length
    ? page + 1 + ' / ' + Math.ceil(hits.length / size)
    : t('无匹配行', 'No matching lines')
}
async function pick(i) {
  try {
    const file = await tm.fs.pickText()
    if (!file) return
    const next = pair.slice()
    next[i] = file
    const computed = compare(next[0]?.text || '', next[1]?.text || '')
    pair[i] = file
    result = pair[0] && pair[1] ? computed : undefined
    page = 0
    error = false
    $('input').value = ''
  } catch {
    error = true
  }
  render()
}
$('#a').onclick = () => pick(0)
$('#b').onclick = () => pick(1)
$('#changes').onclick = () => {
  changed = !changed
  page = 0
  render()
}
$('input').oninput = () => {
  page = 0
  render()
}
$('#prev').onclick = () => {
  page--
  render()
}
$('#next').onclick = () => {
  page++
  render()
}
start()
