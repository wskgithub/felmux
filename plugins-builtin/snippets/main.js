const tm = termManager.init('snippets')
tm.panel.useTheme()
const $ = (selector) => document.querySelector(selector)
let en = false
const t = (zh, english) => (en ? english : zh)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') tm.panel.close()
})
document.body.innerHTML =
  '<h2></h2><p></p><input id="filter" type="search"><div id="items"></div><section id="edit"><input id="name" maxlength="64"><textarea id="code" rows="3" maxlength="4096" spellcheck="false"></textarea><div class="row"><button id="save" class="primary"></button><button id="cancel"></button></div></section><output role="status"></output>'
const nameField = $('#name'),
  code = $('#code'),
  search = $('#filter'),
  status = $('output')
let records = [],
  editing = null
const valid = (r) =>
  typeof r?.name === 'string' &&
  r.name.trim() &&
  r.name.length <= 64 &&
  typeof r.code === 'string' &&
  r.code.trim() &&
  r.code.length <= 4096 &&
  !/[\p{Cc}\u2028\u2029]/u.test(r.code)
try {
  const saved = JSON.parse(localStorage.getItem('snippets-v1') || '[]')
  if (Array.isArray(saved)) records = saved.filter(valid).slice(0, 150)
} catch {
  status.textContent = 'Storage unavailable'
}
function persist(next) {
  try {
    localStorage.setItem('snippets-v1', JSON.stringify(next))
  } catch {
    status.textContent = t('无法保存，请检查本地存储', 'Cannot save to local storage')
    return false
  }
  records = next
  return true
}
function clear() {
  editing = null
  nameField.value = code.value = status.textContent = ''
  render()
}
function render() {
  $('h2').textContent = t('命令片段', 'Command snippets')
  $('p').textContent = t(
    '只插入，不回车。请勿保存密码或密钥。',
    'Inserts without Enter. Do not save passwords or keys.'
  )
  for (const [el, text] of [
    [search, t('查找片段', 'Find snippets')],
    [nameField, t('名称，如查看分支', 'Name, e.g. List branches')],
    [code, t('单行命令，如 git branch', 'One line, e.g. git branch')]
  ]) {
    el.placeholder = text
    el.setAttribute('aria-label', text)
  }
  $('#save').textContent = editing ? t('更新', 'Update') : t('保存片段', 'Save snippet')
  $('#cancel').textContent = t('清空', 'Clear')
  const items = $('#items')
  items.replaceChildren()
  const query = search.value.toLowerCase()
  for (const item of records) {
    if (!(item.name + ' ' + item.code).toLowerCase().includes(query)) continue
    const card = document.createElement('section')
    card.innerHTML = '<strong></strong><pre></pre><div class="row"></div>'
    card.querySelector('strong').textContent = item.name
    card.querySelector('pre').textContent = item.code
    function button(label, action) {
      const b = document.createElement('button')
      b.textContent = label
      b.onclick = action
      card.querySelector('.row').appendChild(b)
    }
    button(t('插入', 'Insert'), async () => {
      const id = await tm.tabs.active()
      if (!id) {
        status.textContent = t('没有活动终端', 'No active terminal')
        return
      }
      tm.terminals.write(id, item.code)
      tm.panel.close()
    })
    button(t('编辑', 'Edit'), () => {
      editing = item
      nameField.value = item.name
      code.value = item.code
      render()
      code.focus()
    })
    button(t('删除', 'Delete'), (e) => {
      if (!e.currentTarget.dataset.confirm) {
        e.currentTarget.dataset.confirm = 'yes'
        e.currentTarget.textContent = t('确认删除', 'Confirm')
        return
      }
      if (persist(records.filter((r) => r !== item))) {
        if (item === editing) clear()
        else render()
      }
    })
    items.appendChild(card)
  }
}
search.oninput = render
$('#cancel').onclick = clear
$('#save').onclick = () => {
  const item = { name: nameField.value.trim(), code: code.value }
  if (!valid(item)) {
    status.textContent = t(
      '请填写名称和不含控制字符的单行命令',
      'Enter a name and one line without control characters'
    )
    return
  }
  if (!editing && records.length >= 150) {
    status.textContent = t('最多保存 150 条', 'Limit of 150 snippets')
    return
  }
  if (persist([item, ...records.filter((r) => r !== editing)])) {
    search.value = ''
    clear()
  }
}

function language(lang) {
  en = lang === 'en'
  document.documentElement.lang = lang
  render()
}
tm.on('language-changed', (e) => language(e.language))
tm.ui.language().then(language)
