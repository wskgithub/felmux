// 预览只接收字符串，不持有 tm、路径或文件权限。HTML 不进入插件的活动 DOM。
const elements = new Set(
  (
    'main header footer nav section article aside div span h1 h2 h3 h4 h5 h6 p pre code blockquote ' +
    'kbd samp var strong b em i u s sub sup small del ins mark time abbr br wbr hr ol ul li dl dt dd ' +
    'table caption colgroup col thead tbody tfoot tr th td figure figcaption details summary ' +
    'address bdi bdo label legend fieldset a img picture center'
  ).split(' ')
)
const attrs = [
  'id',
  'class',
  'lang',
  'dir',
  'title',
  'hidden',
  'open',
  'colspan',
  'rowspan',
  'start',
  'alt',
  'width',
  'height'
]
const escapeText = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

// 保留排版和嵌入图片，丢弃导航、表单、事件和外部资源。用 template 在惰性文档中
// 解析，随后单独序列化允许的 HTML 元素。即使页面没有脚本，也不能让 meta refresh 导航。
export function staticDocument(source, nonce) {
  if (!nonce) throw new Error('Missing style nonce')
  const template = document.createElement('template')
  template.innerHTML = source
  let count = 0
  const css = [
    'body{font:15px/1.55 system-ui,sans-serif;margin:14px;overflow-wrap:anywhere}' +
      'img{max-width:100%;height:auto}pre{white-space:pre-wrap}a{color:#1266a6}table{border-collapse:collapse}'
  ]
  // template 里的 style 属性受插件 CSP 约束，不能依赖 node.style 已经解析。
  // 在未挂载的声明对象里解析，合法声明随文档样式表进入隔离帧。
  const declarations = document.createElement('span').style
  const inline = []
  function serialize(node, depth) {
    if (++count > 8000 || depth > 80) throw new RangeError()
    if (node.nodeType === Node.TEXT_NODE) return escapeText(node.data)
    if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml') return ''
    const tag = node.localName
    if (tag === 'style') {
      css.push(node.textContent)
      return ''
    }
    if (!elements.has(tag) && tag !== 'form') return ''
    let html = ''
    if (tag !== 'form') {
      html = '<' + tag
      for (const attr of attrs) {
        if (node.hasAttribute(attr)) html += ' ' + attr + '="' + escapeText(node.getAttribute(attr)) + '"'
      }
      if (node.hasAttribute('style')) {
        const id = inline.length
        declarations.cssText = node.getAttribute('style')
        inline.push('[data-fx="' + id + '"]{' + declarations.cssText + '}')
        html += ' data-fx="' + id + '"'
      }
      if (tag === 'img') {
        const src = node.getAttribute('src') || ''
        if (/^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[a-z0-9+/=\s]+$/i.test(src))
          html += ' src="' + src + '"'
      }
      html += '>'
      if (['br', 'wbr', 'hr', 'col', 'img'].includes(tag)) return html
    }
    for (const child of node.childNodes) html += serialize(child, depth + 1)
    return tag === 'form' ? html : html + '</' + tag + '>'
  }
  let body = ''
  for (const child of template.content.childNodes) body += serialize(child, 0)
  // CSS 是独立 raw-text 节点，不能让作者样式闭合 style 元素。
  const styles = [...css, ...inline, '*{animation:none!important;transition:none!important}']
    .join('\n')
    .replaceAll('<', '\\3c ')
  const policy =
    "default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; style-src 'nonce-" + nonce + "'"
  return (
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' +
    policy +
    '"><style nonce="' +
    nonce +
    '">' +
    styles +
    '</style><body>' +
    body +
    '</body>'
  )
}

// 只构造阅读所需的 DOM。保留 Markdown 链接和图片的说明，不加载目标。
export function markdownView(source) {
  const article = document.createElement('article')
  article.className = 'pv-markdown'
  let list, code, badges
  let nodes = 0
  const add = (tag, parent = article) => {
    if (++nodes > 8000) throw new RangeError()
    return parent.appendChild(document.createElement(tag))
  }
  function inline(parent, text) {
    let start = 0
    for (const m of text.matchAll(
      /\x60([^\x60]+)\x60|\*\*([^*]+)\*\*|(!?)\[([^\[\]]{1,512})\]\(([^)]{1,2048})\)/g
    )) {
      parent.append(text.slice(start, m.index))
      if (m[4]) {
        const label = add('span', parent)
        label.className = m[3] ? 'md-image' : 'md-link'
        label.textContent = m[4]
        label.title = m[5]
      } else add(m[1] ? 'code' : 'strong', parent).textContent = m[1] || m[2]
      start = m.index + m[0].length
    }
    parent.append(text.slice(start))
  }

  const lines = source.split(/\r?\n/)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (/^ *\x60{3}/.test(line)) {
      list = badges = null
      code = code ? null : add('pre')
      continue
    }
    if (code) {
      code.append(line + '\n')
      continue
    }
    const item = /^\s*([-*+]|\d+\.)\s+/.exec(line)
    if (!item) list = null
    const badge = /^\[!\[([^\]]+)\]\([^)]+\)\]\([^)]+\)\s*$/.exec(line)
    if (badge) {
      if (!badges) {
        badges = add('div')
        badges.className = 'md-badges'
      }
      add('span', badges).textContent = badge[1]
      continue
    }
    badges = null
    if (!line.trim()) continue
    // README 常用含标志的 HTML 标题。只取惰性模板中的文字。
    const html = /^<h([1-6])(?:\s[^>]*)?>(.*)<\/h\1>\s*$/i.exec(line)
    if (html) {
      const template = document.createElement('template')
      template.innerHTML = html[2]
      add('h' + html[1]).textContent = template.content.textContent.trim()
      continue
    }
    if (line.startsWith('|') && /^\|(?:\s*:?-{2,}:?\s*\|)+\s*$/.test(lines[i + 1] || '')) {
      const table = add('table')
      const row = (value, tag) => {
        const tr = add('tr', table)
        for (const cell of value
          .trim()
          .replace(/^\||\|$/g, '')
          .split('|'))
          inline(add(tag, tr), cell.trim())
      }
      row(line, 'th')
      i++
      while (lines[i + 1]?.startsWith('|')) row(lines[++i], 'td')
      continue
    }
    if (/^(-{3,}|\*{3,})$/.test(line)) {
      add('hr')
      continue
    }
    const heading = /^(#{1,6})\s+/.exec(line)
    if (item) {
      const tag = item[1].endsWith('.') ? 'ol' : 'ul'
      if (list?.localName !== tag) list = add(tag)
      inline(add('li', list), line.slice(item[0].length))
    } else if (heading) inline(add('h' + heading[1].length), line.slice(heading[0].length))
    else if (line.startsWith('> ')) inline(add('blockquote'), line.slice(2))
    else inline(add('p'), line)
  }
  return article
}

// 只改空白，避免 JSON.stringify 改写大整数、指数、重复键和转义序列。
export function prettyJson(source) {
  JSON.parse(source)
  const chunks = []
  let depth = 0
  for (const [token] of source.matchAll(/"(?:[^"\\]|\\.)*"|\[\s*\]|\{\s*\}|[^\s"{}\[\],:]+|[{}\[\],:]/g)) {
    if (depth > 60 || chunks.length > 30000) throw new RangeError()
    if (token === '}' || token === ']') chunks.push('\n' + '  '.repeat(--depth))
    chunks.push(token === ':' ? ': ' : token)
    if (token === '{' || token === '[') depth++
    if (token === ',' || token === '{' || token === '[') chunks.push('\n' + '  '.repeat(depth))
  }
  return chunks.join('')
}
