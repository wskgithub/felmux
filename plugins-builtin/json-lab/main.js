const tm = termManager.init('json-lab')
const { t, el, copy } = tm.panel.useKit(render)
const $ = (selector) => document.querySelector(selector)
document.body.innerHTML =
  '<header><h2></h2><button id="copy"></button></header><p></p><div class="segments"><button id="source"></button><button id="tree"></button></div><div id="outline" class="editor" hidden></div><textarea class="editor" aria-label="JSON" rows="15" spellcheck="false" placeholder=\'{"ok": true}\'></textarea><div class="tools"><button class="primary" id="format"></button><button id="compact"></button><button id="validate"></button><button id="undo" disabled></button></div><output role="status"></output>'
const outline = $('#outline')
const tokens = /"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g
const editor = $('textarea')
let before = ''
// Pasted JSON is limited to 256K. Indentation can expand it to 1M.
let generated = false
function render() {
  $('h2').textContent = t('JSON 工具箱', 'JSON Lab')
  $('p').textContent = t('仅在本地处理，不自动读取剪贴板。', 'Local processing. Paste JSON to get started.')
  $('#format').textContent = t('格式化', 'Format')
  $('#compact').textContent = t('压缩', 'Compact')
  $('#validate').textContent = t('校验', 'Validate')
  $('#undo').textContent = t('撤销', 'Undo')
  $('#source').textContent = t('源码', 'Source')
  $('#tree').textContent = t('树形视图', 'Tree')
  $('#copy').textContent = t('复制 JSON', 'Copy JSON')
  $('#copy').disabled = !editor.value
  if (!outline.hidden)
    $('output').textContent = t('点击键名或数组序号复制路径', 'Click a key or index to copy its path')
  setTree(!outline.hidden)
}
function setTree(active) {
  editor.hidden = active
  outline.hidden = !active
  $('.tools').hidden = active
  $('#source').setAttribute('aria-pressed', String(!active))
  $('#tree').setAttribute('aria-pressed', String(active))
  if (!active) outline.replaceChildren()
}
// Walk validated tokens, not parsed JS numbers or object keys. Preserve duplicate keys.
function tree(text) {
  const stack = []
  let count = 0
  const root = document.createDocumentFragment()
  let key
  for (const match of text.matchAll(tokens)) {
    const token = match[0]
    if (token === ',' || token === ':') continue
    if (token === ']' || token === '}') {
      stack.pop()
      continue
    }
    const parent = stack.at(-1)
    if (parent?.object && key === undefined) {
      key = token
      continue
    }
    if (++count > 1000 || stack.length > 64) {
      root.append(
        el(
          'small',
          'warn',
          t('树形视图已截断，完整内容见源码', 'Tree truncated. See source for the full document.')
        )
      )
      break
    }
    const label = parent ? (key ?? String(parent.index++)) : '$'
    const path = parent ? parent.path + '[' + label + ']' : '$'
    key = undefined
    const branch = token === '{' || token === '['
    const node = el(branch ? 'details' : 'div', 'node')
    const line = branch ? el('summary') : node
    if (branch) {
      node.open = stack.length < 2
      node.append(line)
      stack.push({ node, object: token === '{', path, index: 0 })
    }
    const button = el('button', 'path', label)
    button.title = path.length > 256 ? path.slice(0, 253) + '…' : path
    button.onclick = (e) => {
      e.preventDefault()
      copy(path)
    }
    line.append(
      button,
      ' ',
      el(
        'code',
        branch ? 'muted' : token[0] === '"' ? 'positive' : 'warn',
        branch ? token + (token === '{' ? '}' : ']') : token
      )
    )
    ;(parent?.node ?? root).append(node)
  }
  outline.replaceChildren(root)
  setTree(true)
}
$('#tree').onclick = () => transform('tree')
$('#copy').onclick = () => {
  if (editor.value) copy(editor.value)
}
$('#source').onclick = () => {
  setTree(false)
  $('output').textContent = ''
  editor.focus()
}
// Some V8 diagnostics omit the offset for malformed literals. Walk only
// complete JSON tokens in that case so an invalid value on line N stays on N.
function errorPosition(text, message) {
  const at = /at position (\d+)/.exec(message)
  if (at) return Number(at[1])
  if (/end of JSON/i.test(message)) return text.length
  const valid =
    /[ \n\r\t,:{}\[\]]+|"(?:\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4})|[^"\\\x00-\x1f])*"|true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y
  let pos = 0
  while (pos < text.length && valid.test(text)) pos = valid.lastIndex
  return pos
}
// Validate separately. Re-emitting the parsed value would round large integers.
function transform(mode) {
  const text = editor.value
  const output = $('output')
  output.className = 'warn'
  try {
    if (text.length > 262144 && !generated) throw Error(t('最多 256K 字符', 'Limit of 256K characters'))
    JSON.parse(text)
    if (mode === 'tree') {
      tree(text)
      output.textContent = t('点击键名或数组序号复制路径', 'Click a key or index to copy its path')
      output.className = ''
      return
    }
    if (mode !== 'validate') {
      const pretty = mode === 'format'
      let next = '',
        depth = 0,
        last = ''
      const indent = () => (pretty ? '\n' + '  '.repeat(depth) : '')
      for (const [token] of text.matchAll(tokens)) {
        const end = token === '}' || token === ']'
        const opened = last === '{' || last === '['
        if (end) depth--
        if (end ? !opened : opened || last === ',') next += indent()
        if (token === '[' || token === '{') depth++
        next += token === ':' && pretty ? ': ' : token
        if (depth > 100 || next.length > 1_048_576)
          throw Error(t('嵌套或输出太大', 'Nesting or output limit exceeded'))
        last = token
      }
      before = text
      $('#undo').disabled = false
      editor.value = next
      generated = true
    }
    output.textContent = t('校验通过', 'Valid JSON') + ' · ' + editor.value.length + t(' 字符', ' characters')
    output.className = ''
  } catch (err) {
    if (!(err instanceof SyntaxError)) {
      output.textContent = err.message
      return
    }
    const pos = errorPosition(text, err.message)
    const lines = text.slice(0, pos).split('\n')
    output.textContent =
      t('JSON 格式错误', 'Invalid JSON') +
      ' · ' +
      t('行 ', 'Line ') +
      lines.length +
      t('，列 ', ', column ') +
      (lines.at(-1).length + 1)
    editor.focus()
    editor.setSelectionRange(pos, pos + 1)
  }
}
for (const id of ['format', 'compact', 'validate']) $('#' + id).onclick = () => transform(id)
editor.oninput = () => {
  generated = false
  $('#copy').disabled = !editor.value
  $('output').textContent = ''
  $('#undo').disabled = true
}
$('#undo').onclick = () => {
  editor.value = before
  editor.oninput()
  generated = true
}
