const tm = termManager.init('snippets')
const { t, el, copy, feedback } = tm.panel.useKit(render)
const canInsert = tm.terminals.has('tabs') && tm.terminals.has('input')
const $ = (selector) => document.querySelector(selector)
document.body.innerHTML =
  '<header><h2></h2><span class="badge" id="count"></span><button id="new" class="primary" aria-controls="edit"></button></header><p></p><div class="split"><input class="grow" id="filter" type="search"><select id="category"></select></div><output role="status"></output><div id="edit" class="card"><b></b><input id="name" maxlength="64"><input id="tag" maxlength="24"><textarea id="code" rows="3" maxlength="4096" spellcheck="false"></textarea><output role="status" id="error"></output><div class="tools"><button id="save" class="primary"></button><button id="cancel"></button></div></div><div id="items"></div>'
const tag = $('#tag'),
  category = $('#category'),
  create = $('#new'),
  form = $('#edit')
const nameField = $('#name'),
  code = $('#code'),
  search = $('#filter'),
  status = $('output')
let records = [],
  editing = null,
  creating = false,
  readError = false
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
  if (Array.isArray(saved))
    records = saved
      .filter(valid)
      .slice(0, 150)
      .map((r) => ({
        ...r,
        tag: typeof r.tag === 'string' ? r.tag.slice(0, 24) : '',
        pinned: r.pinned === true
      }))
} catch {
  readError = true
}
function persist(next) {
  try {
    localStorage.setItem('snippets-v1', JSON.stringify(next))
  } catch {
    feedback(t('无法保存，请检查本地存储', 'Cannot save to local storage'))
    return false
  }
  records = next
  return true
}
function clear(returnTo) {
  editing = null
  creating = false
  tag.value = nameField.value = code.value = $('#error').textContent = ''
  render(null, returnTo)
  if (!form.hidden) nameField.focus()
  else if (!returnTo || document.activeElement === document.body) create.focus()
}
function render(focusPin, focusEdit) {
  $('h2').textContent = t('命令片段', 'Snippets')
  if (readError) status.textContent = t('无法读取本地片段', 'Cannot load local snippets')
  create.textContent = t('＋ 新建', '+ New')
  create.hidden = !records.length
  create.disabled = !!editing
  create.setAttribute('aria-expanded', String(creating))
  form.hidden = !!records.length && !creating && !editing
  $('#count').textContent = records.length + ' / 150'
  $('p').textContent = t(
    '只插入，不回车。请勿保存密码或密钥。',
    'Inserts without Enter. Do not save passwords or keys.'
  )
  if (!canInsert)
    $('p').textContent = t(
      '已禁用插入。可复制片段，或在插件中心授权标签和输入。',
      'Copy is available. Grant tab and input access in Plugin Center to insert.'
    )
  for (const [el, text] of [
    [search, t('搜索片段 · Ctrl+F', 'Find · Ctrl+F')],
    [tag, t('分类（可选）', 'Category (optional)')],
    [nameField, t('名称，如查看分支', 'Name, e.g. List branches')],
    [code, t('单行命令，如 git branch', 'One line, e.g. git branch')]
  ]) {
    el.placeholder = text
    el.setAttribute('aria-label', text)
  }
  $('#save').textContent = editing ? t('更新', 'Update') : t('保存片段', 'Save snippet')
  $('#cancel').textContent = records.length ? t('取消', 'Cancel') : t('清空', 'Clear')
  $('#edit b').textContent = editing ? t('编辑片段', 'Edit snippet') : t('新片段', 'New snippet')
  const items = $('#items')
  if (!editing && form.nextElementSibling !== items) items.before(form)
  items.replaceChildren()
  const selected = category.value
  category.setAttribute('aria-label', t('分类', 'Category'))
  category.replaceChildren(new Option(t('全部分类', 'All'), ''))
  for (const value of new Set(records.map((r) => r.tag).filter(Boolean)))
    category.add(new Option(value, value))
  category.value = selected
  if (category.selectedIndex < 0) category.selectedIndex = 0
  category.style.maxWidth = '44%'
  const query = search.value.toLowerCase()
  const sorted = [...records].sort((a, b) => Number(b.pinned) - Number(a.pinned))
  for (const item of sorted) {
    if (
      item !== editing &&
      ((category.value && category.value !== item.tag) ||
        !(item.name + ' ' + item.code + ' ' + item.tag).toLowerCase().includes(query))
    )
      continue
    if (item === editing) {
      items.append(form)
      continue
    }
    const card = document.createElement('section')
    card.innerHTML = '<div class="split"><strong></strong></div><pre></pre><div class="tools"></div>'
    card.querySelector('strong').textContent = item.name
    card.querySelector('pre').textContent = item.code
    if (item.tag) card.firstChild.append(el('span', 'badge', item.tag))
    function button(label, action) {
      const b = document.createElement('button')
      b.textContent = label
      b.onclick = action
      card.querySelector('.tools').appendChild(b)
      return b
    }
    const insert = button(t('插入', 'Insert'), async () => {
      try {
        const id = await tm.tabs.active()
        if (!id || !(await tm.terminals.writeChecked(id, item.code))) throw Error()
        tm.panel.close()
      } catch {
        status.textContent = t(
          '无法插入，请检查当前终端及输入权限。',
          'Check the current tab and input permission.'
        )
      }
    })
    insert.className = 'primary'
    insert.disabled = !canInsert
    button(t('复制', 'Copy'), () => copy(item.code))
    const pin = button(item.pinned ? t('★ 置顶', '★ Pinned') : t('☆ 置顶', '☆ Pin'), () => {
      const updated = { ...item, pinned: !item.pinned }
      if (persist(records.map((r) => (r === item ? updated : r)))) {
        render(updated)
      }
    })
    pin.setAttribute('aria-pressed', String(item.pinned))
    const edit = button(t('编辑', 'Edit'), () => {
      $('#error').textContent = ''
      editing = item
      tag.value = item.tag
      nameField.value = item.name
      code.value = item.code
      render()
      code.focus()
    })
    edit.disabled = !!editing || creating
    button(t('删除', 'Delete'), (e) => {
      if (!e.currentTarget.dataset.confirm) {
        e.currentTarget.dataset.confirm = 'yes'
        e.currentTarget.textContent = t('确认删除', 'Confirm')
        return
      }
      if (persist(records.filter((r) => r !== item))) {
        render()
      }
    })
    items.appendChild(card)
    if (item === focusPin) pin.focus()
    if (item === focusEdit) edit.focus()
  }
  if (!items.childElementCount && records.length)
    items.append(el('div', 'empty', t('无匹配片段', 'No matching snippets')))
}
search.oninput = category.onchange = render
create.onclick = () => {
  if (records.length >= 150) {
    feedback(t('最多保存 150 条', 'Limit of 150 snippets'))
    return
  }
  if (!creating) {
    creating = true
    render()
  }
  nameField.focus()
}
$('#cancel').onclick = () => clear(editing)
$('#save').onclick = () => {
  const item = {
    name: nameField.value.trim(),
    code: code.value,
    tag: tag.value.trim(),
    pinned: editing?.pinned ?? false
  }
  if (!valid(item)) {
    $('#error').textContent = t(
      '请填写名称和不含控制字符的单行命令',
      'Enter a name and one line without control characters'
    )
    return
  }
  if (!editing && records.length >= 150) {
    $('#error').textContent = t('最多保存 150 条', 'Limit of 150 snippets')
    return
  }
  if (persist([item, ...records.filter((r) => r !== editing)])) {
    search.value = category.value = ''
    feedback(t('已保存', 'Saved'))
    clear(item)
  }
}
