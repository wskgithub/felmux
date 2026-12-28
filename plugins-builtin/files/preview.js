import { markdownView, prettyJson, staticDocument } from './document.js'

const imageMime = new Map(
  Object.entries({
    png: 'png',
    jpg: 'jpeg',
    jpeg: 'jpeg',
    jfif: 'jpeg',
    gif: 'gif',
    webp: 'webp',
    bmp: 'bmp',
    svg: 'svg+xml',
    ico: 'x-icon',
    avif: 'avif',
    apng: 'png'
  })
)
const documents = new Map(
  Object.entries({
    html: 'html',
    htm: 'html',
    md: 'markdown',
    markdown: 'markdown',
    json: 'json'
  })
)
const maxImage = 8_000_000
const maxDocument = 512_000
const maxLines = 500
const maxChars = 150_000
const extension = (name) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '')

export function fileType(name) {
  const ext = extension(name)
  return imageMime.has(ext) ? 'image' : documents.get(ext) || 'text'
}

// 只解析完整文档，源码则按行数与字符数双重限制，防止压缩成单行的文件拖慢布局。
function excerpt(text) {
  const lines = text.slice(0, maxChars).split('\n', maxLines + 1)
  return { text: lines.slice(0, maxLines).join('\n'), cut: text.length > maxChars || lines.length > maxLines }
}

async function readPreview(fs, e, path, active) {
  if (e.kind === 'dir') {
    const r = await fs.list(path)
    return {
      kind: 'dir',
      count: r.entries.length,
      truncated: r.truncated,
      names: r.entries.slice(0, 8).map((x) => x.name + (x.kind === 'dir' ? '/' : ''))
    }
  }
  if (e.kind === 'symlink') {
    const st = await fs.stat(path)
    return { kind: 'link', target: st.target || '?' }
  }
  if (e.kind !== 'file') return { kind: 'binary' }
  if (!e.size) return { kind: 'empty' }
  const ext = extension(e.name)
  const kind = fileType(e.name)
  if (kind === 'image') {
    if (e.size > maxImage) return { kind: 'oversize' }
    const r = await fs.readBase64(path)
    if (r.truncated) return { kind: 'oversize' }
    return { kind, ext, size: r.size, url: 'data:image/' + imageMime.get(ext) + ';base64,' + r.data }
  }
  let r
  try {
    r = await fs.readText(path)
  } catch (error) {
    if (String(error.message).includes('binary file')) return { kind: 'binary' }
    throw error
  }
  if (!active()) return
  const text = r.text.replace(/^\uFEFF/, '')
  const source = excerpt(text)
  const result = { kind: 'text', size: r.size, text: source.text, truncated: source.cut || r.truncated }
  if (kind === 'text') return result
  if (r.truncated || r.size > maxDocument || (kind === 'markdown' && source.cut)) {
    result.note = 'large'
    return result
  }
  try {
    if (kind === 'json') result.formatted = prettyJson(text)
    if (kind === 'html') result.html = staticDocument(text, document.querySelector('style[nonce]')?.nonce)
    result.kind = kind
  } catch (err) {
    result.note = err instanceof SyntaxError ? 'invalid' : 'complex'
  }
  return result
}

function element(tag, cls, text) {
  const el = document.createElement(tag)
  if (cls) el.className = cls
  if (text !== undefined) el.textContent = text
  return el
}

const icons = {
  expand: 'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  restore: 'M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6',
  copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  wrap: 'M3 5h18M3 11h14a4 4 0 1 1 0 8h-5m3-3-3 3 3 3M3 17h4',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  fit: 'M2 6h20v12H2zM6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3'
}

function control(action, label, handler, text) {
  const b = element('button', 'pv-button', text)
  b.type = 'button'
  b.title = label
  b.dataset.action = action
  b.setAttribute('aria-label', label)
  if (icons[action]) {
    // 只有本模块的线图标常量进入此处。
    b.innerHTML =
      '<svg aria-hidden="true" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="' +
      icons[action] +
      '"/></svg>'
  }
  b.addEventListener('click', handler)
  return b
}

export function createPreview(root, fs, tr, fmtSize, list, ensureVisible, copyText) {
  let current,
    timer,
    seq = 0
  let folded = localStorage.getItem('files.pvFold') === '1'
  let expanded = false
  let wrap = localStorage.getItem('files.wrap') !== '0'
  let data = { kind: 'none' }
  const bar = element('div', 'pv-bar')
  const tools = element('div', 'pv-tools')
  const body = element('div', 'pv-body')
  const info = element('div', 'pv-info')
  const grip = element('div', 'pv-grip')
  const height = Number(localStorage.getItem('files.height'))
  if (height >= 20 && height <= 75) root.style.setProperty('--preview-height', height + '%')
  grip.setAttribute('role', 'separator')
  grip.setAttribute('aria-orientation', 'horizontal')
  grip.tabIndex = 0
  function resize(y) {
    const percent = Math.max(
      20,
      Math.min(75, Math.round((100 * (root.getBoundingClientRect().bottom - y)) / innerHeight))
    )
    root.style.setProperty('--preview-height', percent + '%')
    grip.setAttribute('aria-valuenow', String(percent))
    ensureVisible()
  }
  grip.addEventListener('pointerdown', (e) => {
    if (e.button === 0) grip.setPointerCapture(e.pointerId)
  })
  grip.addEventListener('pointermove', (e) => {
    if (grip.hasPointerCapture(e.pointerId)) resize(e.clientY)
  })
  const saveHeight = () => localStorage.setItem('files.height', grip.getAttribute('aria-valuenow'))
  grip.addEventListener('lostpointercapture', saveHeight)
  grip.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
    e.preventDefault()
    e.stopPropagation()
    resize(root.getBoundingClientRect().top + (e.key === 'ArrowUp' ? -24 : 24))
    saveHeight()
  })

  function layout() {
    root.hidden = !current
    root.classList.toggle('folded', folded)
    root.classList.toggle('expanded', expanded)
    list.hidden = expanded
    if (!current) return
    const title = control('fold', folded ? tr('展开预览') : tr('折叠预览'), () => {
      folded = !folded
      expanded = false
      localStorage.setItem('files.pvFold', folded ? '1' : '0')
      select(current.entry, current.path, { delay: 0 })
      ensureVisible()
    })
    title.classList.add('pv-title')
    title.setAttribute('aria-expanded', String(!folded))
    title.append(
      element('span', 'pv-fold', folded ? '▸' : '▾'),
      element('span', 'pv-tag', tr('预览')),
      element('span', 'pv-name', current.entry.name)
    )
    title.title += ' · ' + current.entry.name
    const toggle = expanded
      ? control('restore', tr('返回列表 (Esc)'), toggleFull)
      : control('expand', tr('放大预览 (Enter)'), toggleFull)
    bar.replaceChildren(title, tools, toggle)
    grip.title = tr('拖动调整预览高度')
    grip.setAttribute('aria-label', grip.title)
    grip.setAttribute('aria-valuenow', parseInt(root.style.getPropertyValue('--preview-height')) || 40)
    grip.setAttribute('aria-valuemin', '20')
    grip.setAttribute('aria-valuemax', '75')
  }

  function toggleFull() {
    if (!current) return
    expanded = !expanded
    if (folded) {
      folded = false
      localStorage.setItem('files.pvFold', '0')
      select(current.entry, current.path, { delay: 0 })
    } else layout()
    if (!expanded) ensureVisible()
    if (!expanded) list.focus({ preventScroll: true })
  }

  function image(p) {
    const img = element('img')
    img.alt = current.entry.name
    img.draggable = false
    img.decoding = 'async'
    const stage = element('div', 'pv-image')
    const loading = element('span', 'pv-loading', tr('正在解码…'))
    stage.append(img, loading)
    body.append(stage)
    img.onerror = () => {
      if (p !== data || !img.isConnected) return
      p.kind = 'broken'
      render()
    }
    img.onload = () => {
      if (p !== data || !img.isConnected) return
      loading.remove()
      info.textContent =
        p.ext.toUpperCase() +
        '  ·  ' +
        img.naturalWidth +
        ' × ' +
        img.naturalHeight +
        '  ·  ' +
        fmtSize(p.size)
      const percent = control('actual', tr('原始尺寸'), () => zoom(1))
      function zoom(value) {
        p.scale = value === 0 ? 0 : Math.min(8, Math.max(0.05, value))
        img.style.width = p.scale ? Math.max(1, Math.round(p.scale * img.naturalWidth)) + 'px' : ''
        stage.classList.toggle('scaled', !!p.scale)
        percent.textContent = p.scale ? Math.round(p.scale * 100) + '%' : tr('适应')
        if (!p.scale) stage.scrollTo(0, 0)
      }
      const step = (factor) => zoom((p.scale || img.clientWidth / img.naturalWidth) * factor)
      tools.append(
        control('minus', tr('缩小'), () => step(0.8)),
        percent,
        control('plus', tr('放大'), () => step(1.25)),
        control('fit', tr('适应窗口'), () => zoom(0))
      )
      img.ondblclick = () => zoom(p.scale ? 0 : 1)
      zoom(p.scale || 0)
    }
    img.src = p.url
  }

  function sourceView(text, cut) {
    const pre = element('pre', 'pv-source', text)
    pre.classList.toggle('wrap', wrap)
    const button = control('wrap', tr('自动换行'), () => {
      wrap = !wrap
      localStorage.setItem('files.wrap', wrap ? '1' : '0')
      pre.classList.toggle('wrap', wrap)
      button.setAttribute('aria-pressed', String(wrap))
    })
    button.setAttribute('aria-pressed', String(wrap))
    const copy = control('copy', cut ? tr('复制已显示的部分') : tr('复制文本'), () => {
      const ok = copyText(text)
      info.textContent = ok ? tr('已复制文本') : tr('请选中文本后复制')
    })
    tools.append(button,copy)
    body.append(pre)
    if (cut) info.append('  ·  ' + tr('内容已截断'))
  }

  function render() {
    const p = data
    body.replaceChildren()
    tools.replaceChildren()
    info.textContent = ''
    body.scrollTop = body.scrollLeft = 0
    root.dataset.kind = p.kind
    if (!current || folded) return
    const note = (text) => body.append(element('div', 'pv-note', text))
    info.textContent = fmtSize(p.size ?? current.entry.size)
    if (['html', 'markdown', 'json'].includes(p.kind)) {
      const label = p.kind === 'json' ? tr('格式化') : tr('预览')
      const view = control(
        'mode',
        p.source ? label : tr('源码'),
        () => {
          p.source = !p.source
          render()
          tools.querySelector('[data-action=mode]').focus({ preventScroll: true })
        },
        p.source ? label : tr('源码')
      )
      tools.append(view)
      info.prepend(p.kind.toUpperCase() + '  ·  ')
      if (p.source) return sourceView(p.text, p.truncated)
    }
    switch (p.kind) {
      case 'loading':
        info.textContent = ''
        return note(tr('正在读取…'))
      case 'image':
        return image(p)
      case 'html': {
        const frame = element('iframe', 'pv-html')
        frame.setAttribute('sandbox', '')
        frame.setAttribute('referrerpolicy', 'no-referrer')
        frame.title = tr('静态 HTML 预览')
        frame.srcdoc = p.html
        body.append(frame)
        info.append('  ·  ' + tr('静态预览 · 已关闭脚本和外部资源'))
        return
      }
      case 'markdown':
        try {
          body.append(markdownView(p.text))
        } catch {
          p.kind = 'text'
          p.note = 'complex'
          render()
        }
        return
      case 'json':
        return sourceView(p.formatted, false)
      case 'text':
        info.prepend('UTF-8  ·  ')
        if (p.note)
          info.append(
            '  ·  ' +
              (p.note === 'invalid'
                ? tr('JSON 格式有误，已显示源码')
                : p.note === 'large'
                  ? tr('文档较大，仅展示源码')
                  : tr('文档较复杂，仅展示源码'))
          )
        return sourceView(p.text, p.truncated)
      case 'dir':
        info.textContent = tr(
          '目录 · {0} 项{1}',
          p.count,
          p.truncated ? tr('（超出单目录上限，已截断）') : ''
        )
        for (const name of p.names) body.append(element('div', 'pv-dir-line', name))
        if (!p.names.length) note(tr('空目录'))
        if (p.count > p.names.length) note(tr('… 共 {0} 项', p.count))
        return
      case 'link':
        return note(tr('符号链接 → {0}', p.target))
      case 'empty':
        return note(tr('空文件'))
      case 'binary':
        return note(tr('二进制文件 · {0}', info.textContent))
      case 'oversize':
        return note(tr('图片超过 8 MB，已跳过预览'))
      case 'broken':
        return note(tr('无法解码图片，请检查文件格式或内容'))
      case 'error':
        return note(tr('预览失败：{0}', p.error))
    }
  }

  // 选择变化时立即作废旧请求（不等防抖结束），折叠时不读盘、不保留大字符串和解码对象。
  function select(entry, path, { reveal = false, delay = reveal ? 0 : 120 } = {}) {
    if (reveal) folded = false
    const token = ++seq
    clearTimeout(timer)
    current = entry ? { entry, path } : null
    if (!current || entry.kind === 'dir') expanded = false
    data = { kind: current && !folded ? 'loading' : 'none' }
    layout()
    render()
    if (!current || folded) return
    timer = setTimeout(async () => {
      try {
        const result = await readPreview(fs, entry, path, () => token === seq)
        if (token !== seq) return
        data = result
      } catch (e) {
        if (token !== seq) return
        data = { kind: 'error', error: String(e.message || e) }
      }
      render()
    }, delay)
  }
  root.hidden = true
  root.append(grip, bar, body, info)
  return {
    select,
    toggleFull,
    get kind() {
      return data.kind
    },
    get folded() {
      return folded
    },
    get expanded() {
      return expanded
    },
    localize() {
      const top = body.scrollTop
      layout()
      render()
      body.scrollTop = top
    }
  }
}
