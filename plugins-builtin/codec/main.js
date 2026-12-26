const tm = termManager.init('codec')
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
document.body.innerHTML =
  '<h2></h2><select><option>Base64</option><option>URL</option></select><textarea maxlength="65536"></textarea><div class="row"><button class="primary" id="encode"></button><button id="decode"></button><button id="swap"></button></div><output></output><section><pre></pre></section>'
let failed = false
function render() {
  $('h2').textContent = t('编码转换', 'Text codec')
  $('textarea').placeholder = t('输入内容，最多 65536 字符', 'Enter up to 65,536 characters')
  $('#encode').textContent = t('编码', 'Encode')
  $('#decode').textContent = t('解码', 'Decode')
  $('#swap').textContent = t('用结果替换', 'Use result')
  $('#swap').disabled = failed || !$('pre').textContent || $('pre').textContent.length > 65536
  $('output').textContent = failed
    ? t('格式无效，请检查编码和输入。', 'Invalid input or encoding.')
    : t('仅在本地处理', 'Processed locally')
}
function convert(decode) {
  const input = $('textarea').value
  failed = false
  try {
    let result = ''
    if ($('select').value === 'URL') result = decode ? decodeURIComponent(input) : encodeURIComponent(input)
    else if (decode)
      result = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
        Uint8Array.from(atob(input), (c) => c.charCodeAt(0))
      )
    else {
      const bytes = new TextEncoder().encode(input)
      for (let i = 0; i < bytes.length; i += 8192)
        result += String.fromCharCode(...bytes.subarray(i, i + 8192))
      result = btoa(result)
    }
    $('pre').textContent = result
  } catch {
    failed = true
    $('pre').textContent = ''
  }
  render()
}
$('#encode').onclick = () => convert(false)
$('#decode').onclick = () => convert(true)
function clearResult() {
  if (!failed && !$('pre').textContent) return
  failed = false
  $('pre').textContent = ''
  render()
}
$('textarea').oninput = clearResult
$('select').onchange = clearResult
$('#swap').onclick = () => {
  $('textarea').value = $('pre').textContent
  clearResult()
}
tm.on('language-changed', (e) => language(e.language))
tm.ui.language().then(language)
