import { tasks } from './tasks.mjs'
const tm = termManager.init('project-tasks')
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
  '<div class="row"><h2></h2><button class="primary" id="open"></button></div><p></p><div class="row"><input type="search" maxlength="128"><button id="stars"></button></div><small role="status"></small><main></main><button hidden id="more"></button>'
let entries = [],
  limit = 50,
  only = false,
  failed = false,
  source = ''
const saved = tm.storage.get('stars')
const starred = new Set(
  Array.isArray(saved) ? saved.filter((x) => typeof x === 'string' && x.length <= 140).slice(-200) : []
)
function render() {
  $('h2').textContent = t('项目任务', 'Project Tasks')
  $('#open').textContent = t('选择文件', 'Open file')
  $('p').textContent = t(
    '选择 package.json 或 Makefile。点击命令后按 Ctrl+C 复制，运行前请检查脚本。',
    'Open package.json or Makefile. Click a command and press Ctrl+C to copy. Review scripts before running.'
  )
  $('input').placeholder = t('搜索任务或脚本', 'Find a task or script')
  $('#stars').textContent = only ? t('全部', 'All') : t('★ 收藏', '★ Starred')
  const query = $('input').value.toLowerCase()
  const hits = entries.filter(
    (x) => (!only || starred.has(x.command)) && (x.name + ' ' + x.detail).toLowerCase().includes(query)
  )
  $('small').textContent = failed
    ? t(
        '请检查权限、格式和大小。最多 1000 个任务和 52 万字符。',
        'Check permission, format and size. Limit 1,000 tasks and 524,288 characters.'
      )
    : source
      ? source + ' · ' + hits.length + ' / ' + entries.length
      : ''
  $('main').replaceChildren(
    ...hits.slice(0, limit).map((x) => {
      const article = document.createElement('article')
      const cmd = document.createElement('input')
      cmd.readOnly = true
      cmd.value = x.command
      cmd.setAttribute('aria-label', x.command)
      cmd.onfocus = cmd.onclick = () => cmd.select()
      const star = document.createElement('button')
      star.className = 'favorite'
      star.textContent = starred.has(x.command) ? '★' : '☆'
      star.title = t('切换收藏', 'Toggle favorite') + ' · ' + x.name
      star.setAttribute('aria-label', star.title)
      star.onclick = () => {
        if (starred.has(x.command)) starred.delete(x.command)
        else starred.add(x.command)
        if (starred.size > 200) starred.delete(starred.values().next().value)
        tm.storage.set('stars', [...starred])
        render()
      }
      const detail = document.createElement('code')
      detail.textContent = x.detail
      article.append(cmd, star, detail)
      return article
    })
  )
  $('#more').hidden = hits.length <= limit
  $('#more').textContent = t('显示更多', 'Show more')
}
$('#open').onclick = async () => {
  try {
    const file = await tm.fs.pickText()
    if (!file) return
    entries = tasks(file.name, file.text)
    source = file.name
    only = false
    limit = 50
    failed = false
    $('input').value = ''
  } catch {
    failed = true
    entries = []
    source = ''
  }
  render()
}
$('#stars').onclick = () => {
  only = !only
  limit = 50
  render()
}
$('input').oninput = () => {
  limit = 50
  render()
}
$('#more').onclick = () => {
  limit += 50
  render()
}
start()
