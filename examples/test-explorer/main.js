const tm = termManager.init('test-explorer')
tm.panel.useTheme()
const $ = (selector) => document.querySelector(selector)
let en = false
const t = (zh, english) => (en ? english : zh)
const css = document.createElement('link')
css.rel = 'stylesheet'
css.href = './style.css'
document.head.appendChild(css)
document.body.innerHTML =
  '<div class="row"><h2></h2><button id="open" class="primary"></button><button id="folder"></button></div><p></p><select hidden></select><small id="notice" hidden></small><output role="status"></output>' +
  '<main hidden><strong id="file"></strong><section id="summary"></section>' +
  '<div class="row"><input type="search" maxlength="160"><button id="failed"></button></div>' +
  '<small></small><div id="cases"></div><button id="more"></button></main>'
const search = $('input')
const list = $('select')
let selection
let report,
  failed = false,
  limit = 80,
  error = ''
function parse(text) {
  if (/<!DOCTYPE/i.test(text)) throw Error('invalid')
  const doc = new DOMParser().parseFromString(text, 'application/xml')
  if (
    !['testsuite', 'testsuites'].includes(doc.documentElement.localName) ||
    doc.querySelector('parsererror')
  )
    throw Error('invalid')
  const tests = doc.getElementsByTagNameNS('*', 'testcase')
  if (tests.length > 10000) throw Error('limit')
  const rows = Array.from(tests, (test) => {
    const children = Array.from(test.children)
    const issue = children.find((el) => ['failure', 'error'].includes(el.localName))
    const skipped = children.some((el) => el.localName === 'skipped')
    const name = test.getAttribute('name') || '—'
    const group = test.getAttribute('classname') || test.parentElement?.getAttribute('name') || ''
    const detail = issue
      ? [issue.getAttribute('message'), issue.textContent.trim()].filter(Boolean).join('\n')
      : ''
    const state = issue ? 'fail' : skipped ? 'skip' : 'pass'
    return {
      name,
      group,
      detail,
      state,
      seconds: test.getAttribute('time'),
      index: [name, group, detail].join(' ').toLowerCase()
    }
  })
  return rows
}
function render() {
  $('h2').textContent = t('测试报告', 'Test Explorer')
  $('#open').textContent = t('打开 XML', 'Open XML')
  $('#folder').textContent = t('选目录', 'Folder')
  list.setAttribute('aria-label', t('选择报告', 'Choose report'))
  if (selection) {
    list.options[0].textContent = selection.name + ' · ' + (list.options.length - 1) + ' XML'
    $('#notice').hidden = !selection.truncated && list.options.length > 1
    $('#notice').textContent = selection.truncated
      ? t('已截断，只扫描前 2,000 项。', 'Limited to the first 2,000 entries.')
      : t('本层没有 XML 文件。', 'No XML files in this folder.')
  }
  $('p').textContent = t(
    '选择 JUnit 报告。仅在本地读取，最多 2 MB。',
    'Choose a JUnit report. Read locally, up to 2 MB.'
  )
  $('output').className = error ? 'warn' : ''
  $('output').textContent =
    error === 'invalid'
      ? t('无法解析 JUnit XML。', 'Invalid JUnit XML.')
      : error === 'limit'
        ? t('最多支持 10,000 条用例。', 'Up to 10,000 cases supported.')
        : error
          ? t('无法读取，请检查插件授权、格式和大小。', 'Check the file permission, format and size.')
          : ''
  $('main').hidden = !report
  if (!report) return
  $('#file').textContent = report.name
  const rows = report.rows
  const labels = { fail: t('失败', 'Failed'), pass: t('通过', 'Passed'), skip: t('跳过', 'Skipped') }
  $('#summary').replaceChildren(
    ...Object.entries(labels).map(([state, name]) => {
      const stat = document.createElement('span')
      stat.className = state
      stat.textContent = rows.filter((row) => row.state === state).length + ' ' + name
      return stat
    })
  )
  search.placeholder = t('搜索用例或错误', 'Find a case or error')
  search.setAttribute('aria-label', search.placeholder)
  $('#failed').textContent = t('只看失败', 'Failures')
  $('#failed').setAttribute('aria-pressed', String(failed))
  const query = search.value.trim().toLowerCase()
  const matches = rows.filter((r) => (!failed || r.state === 'fail') && r.index.includes(query))
  $('main small').textContent = matches.length + ' / ' + rows.length + t(' 条用例', ' cases')
  $('#cases').replaceChildren(
    ...matches.slice(0, limit).map((item, i) => {
      const detail = document.createElement('details')
      const title = document.createElement('summary')
      title.className = item.state
      title.textContent = labels[item.state] + ' · ' + item.name
      const meta = document.createElement('small')
      meta.textContent = [item.group, item.seconds && item.seconds + ' s'].filter(Boolean).join(' · ')
      detail.append(title, meta)
      if (item.state === 'fail') {
        const pre = document.createElement('pre')
        pre.textContent = item.detail || t('未提供错误详情', 'No details provided')
        detail.appendChild(pre)
        detail.open = i === 0
      }
      return detail
    })
  )
  $('#more').hidden = matches.length <= limit
  $('#more').textContent = t('显示更多', 'Show more')
}
async function load(source) {
  const controls = [$('#open'), $('#folder'), list]
  controls.forEach((el) => (el.disabled = true))
  try {
    if (source === 'folder') {
      const folder = await tm.fs.pickFolder()
      if (!folder) return
      selection = folder
      const names = folder.files.filter((name) => /\.xml$/i.test(name))
      list.replaceChildren(new Option('', ''), ...names.map((name) => new Option(name, name)))
      list.hidden = false
      report = undefined
      error = ''
      return
    }
    const file =
      source === 'file'
        ? await tm.fs.pickText()
        : { name: list.value, text: await tm.fs.readFolderText(selection.token, list.value) }
    if (!file) return
    const rows = parse(file.text)
    report = { name: file.name, rows }
    if (source === 'file') list.value = ''
    failed = false
    search.value = ''
    limit = 80
    error = ''
  } catch (e) {
    if (source === 'list') list.value = ''
    error = e.message || 'read'
  } finally {
    controls.forEach((el) => (el.disabled = false))
    render()
  }
}
$('#open').onclick = () => load('file')
$('#folder').onclick = () => load('folder')
list.onchange = () => {
  if (list.value) load('list')
}
search.oninput = () => {
  limit = 80
  render()
}
$('#failed').onclick = () => {
  failed = !failed
  limit = 80
  render()
}
$('#more').onclick = () => {
  limit += 80
  render()
}
function language(lang) {
  en = lang === 'en'
  document.documentElement.lang = lang
  render()
}
tm.on('language-changed', (e) => language(e.language))
tm.ui.language().then(language)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !search.value) tm.panel.close()
})
