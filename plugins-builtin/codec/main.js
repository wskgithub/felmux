const tm = termManager.init('codec')
const { t, copy } = tm.panel.useKit(render)
const $ = (s) => document.querySelector(s)
document.body.innerHTML =
  '<header><h2></h2><select><option>Base64</option><option>URL</option></select></header><div class="segments"><button id="encode"></button><button id="decode"></button></div><div class="split"><label for="source"></label><span class="muted" id="size"></span></div><textarea class="editor" id="source" maxlength="65536" rows="7" spellcheck="false"></textarea><div class="split"><b></b><div class="tools"><button id="swap"></button><button class="primary" id="copy"></button></div></div><pre class="editor" tabindex="0"></pre><output role="status"></output>'
const source = $('textarea'),
  result = $('pre')
let failed = false,
  decode = false,
  timer
function render() {
  $('h2').textContent = t('编码转换', 'Text codec')
  $('select').setAttribute('aria-label', t('格式', 'Format'))
  source.placeholder = t('输入内容，即时转换', 'Type to convert automatically')
  $('label').textContent = t('输入', 'Input')
  $('#size').textContent = source.value.length + ' / 65536'
  $('b').textContent = t('结果', 'Result')
  $('#encode').textContent = t('编码', 'Encode')
  $('#decode').textContent = t('解码', 'Decode')
  $('#encode').setAttribute('aria-pressed', String(!decode))
  $('#decode').setAttribute('aria-pressed', String(decode))
  $('#swap').textContent = t('⇅ 交换', '⇅ Swap')
  $('#copy').textContent = t('复制', 'Copy')
  $('#swap').disabled = !result.textContent || result.textContent.length > 65536
  $('#copy').disabled = !result.textContent
  $('output').className = failed ? 'warn' : ''
  $('output').textContent = failed
    ? t('格式无效，请检查编码和输入。', 'Invalid input or encoding.')
    : result.textContent.length > 65536
      ? t('结果超过输入上限，可复制。', 'Too long to swap. Copy the result instead.')
      : t('仅在本地处理 · UTF-8', 'Processed locally · UTF-8')
}
function convert(direction) {
  clearTimeout(timer)
  decode = direction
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
source.oninput = (event) => {
  clearTimeout(timer)
  failed = false
  result.textContent = ''
  render()
  if (!event.isComposing) timer = setTimeout(() => convert(decode), 160)
}
source.oncompositionend = () => convert(decode)
$('select').onchange = () => convert(decode)
$('#copy').onclick = () => copy(result.textContent)
$('#swap').onclick = () => {
  source.value = result.textContent
  convert(!decode)
}
