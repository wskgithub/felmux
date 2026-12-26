const tm = termManager.init('json-lab')
tm.panel.useTheme()
const $ = (selector) => document.querySelector(selector)
let en = false
const t = (zh, english) => (en ? english : zh)
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') tm.panel.close()
})
document.body.innerHTML =
  '<h2></h2><p></p><textarea aria-label="JSON" rows="16" spellcheck="false" placeholder=\'{"ok": true}\'></textarea><div class="row"><button class="primary" id="format"></button><button id="compact"></button><button id="validate"></button><button id="undo" disabled></button></div><output role="status"></output>'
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
}
// Validate separately. Re-emitting the parsed value would round large integers.
function transform(mode) {
  const text = editor.value
  const output = $('output')
  output.className = 'warn'
  try {
    if (text.length > 262144 && !generated) throw Error(t('最多 256K 字符', 'Limit of 256K characters'))
    JSON.parse(text)
    if (mode !== 'validate') {
      const pretty = mode === 'format'
      let next = '',
        depth = 0,
        last = ''
      const indent = () => (pretty ? '\n' + '  '.repeat(depth) : '')
      for (const [token] of text.matchAll(/"(?:\\.|[^"\\])*"|[{}\[\],:]|[^\s{}\[\],:"]+/g)) {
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
    output.textContent = err.message
  }
}
for (const id of ['format', 'compact', 'validate']) $('#' + id).onclick = () => transform(id)
editor.oninput = () => {
  generated = false
  $('output').textContent = ''
  $('#undo').disabled = true
}
$('#undo').onclick = () => {
  editor.value = before
  editor.oninput()
  generated = true
}

function language(lang) {
  en = lang === 'en'
  document.documentElement.lang = lang
  render()
}
tm.on('language-changed', (e) => language(e.language))
tm.ui.language().then(language)
