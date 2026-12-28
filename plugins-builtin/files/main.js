// 文件面板（官方插件 files）：yazi 式文件管理
// ─────────────────────────────────────────────────────────────────────────────
// 运行在 tmplug://files 沙箱 iframe 里，唯一通道是帧桥暴露的 termManager API
//（postMessage RPC）。文件访问走 fs.*（宿主主进程侧权限 gate 与防御），
// 终端联动走 terminals.write/tabs.create，主题适配走 ui.colors + scheme-changed。
// UI 是手写 DOM + 简单虚拟滚动（行高固定 24px，万级目录不卡）。
//
// 键位（yazi 习惯，部分为避免与终端联动键冲突而改编）：
//   j/k/↑↓ 移动 · Enter/l 进入 · h/Backspace 上一级 · gg/G/Home/End 跳转
//   直接打字过滤（Esc 清除；被动作占用的字母用 / 显式进入）
//   r 刷新 · . 隐藏文件开关 · a 新建 · F2 改名 · x 删除（回收站，y 确认）
//   批量：Space 勾选 · v/V 可视选择（移动划定区间，V 提交）· Ctrl+A 全选/清空
//   剪贴板：Y 复制 · X 剪切 · p 粘贴（跳过已存在）· P 覆盖粘贴
//   排序：,n 名称 · ,m 时间 · ,s 大小 · ,d 目录优先开关
//   书签：m+字符 设置 · '+字符 跳转 · 历史：H 后退 · L 前进
//   s 递归查找（Esc 退出结果视图）· : 直达路径
//   终端联动：c 把终端 cd 过来（选中目录则进该目录，否则当前目录）
//   · t 在此开新标签 · y 贴路径（有选中时贴全部）

/* global termManager */

import english from './en.js'
import { createPreview, fileType } from './preview.js'

function tr(source, ...args) {
  const text = document.documentElement.lang === 'en' ? english[source] ?? source : source
  return text.replace(/\{(\d+)\}/g, (_, i) => String(args[Number(i)]))
}

const tm = termManager.init('files')

// ── 常量 ──
const ROW_H = 24
const OVERSCAN = 4
// ── 状态 ──
const S = {
  cwd: '/',
  entries: [], // 当前目录原始条目（FsEntry[]）
  filtered: [], // 过滤（+隐藏文件剔除）与排序后的视图；find 结果视图时是合成条目（带 abs）
  sel: 0,
  filter: '',
  revealed: null, // 单次跳转到点文件，仅显示该项，保留隐藏文件偏好
  showHidden: localStorage.getItem('files.showHidden') === '1',
  follow: localStorage.getItem('files.followTerm') === '1',
  mode: null, // null | 'filter' | 'newfile' | 'rename' | 'goto' | 'find'
  renameFrom: null, // rename 模式下待改名的绝对路径
  confirmTrash: null, // 待确认删除的绝对路径数组（status 条 y/n）
  msg: '',
  err: false,
  lastG: 0, // gg 序列检测
  listSeq: 0, // 目录加载竞态取消
  // ── 批量选择 ──
  selected: new Set(), // 勾选/可视提交的绝对路径集合（跨目录存活）
  visual: null, // 可视模式锚点下标（null=关闭；非空时 [锚点,当前] 区间实时高亮）
  clip: null, // 文件剪贴板 { mode: 'copy'|'cut', paths: string[] }
  // ── 视图/导航 ──
  sort: { by: 'name', dirsFirst: true }, // by: 'name'|'mtime'|'size'
  bookmarks: {}, // 单字符 → 绝对路径（localStorage 持久化）
  hist: [], // 导航历史（路径栈），histAt 为当前位
  histAt: -1,
  findResults: null, // 非 null 时列表渲染查找结果 { root, q, truncated }
  pendingPrefix: null, // 前缀键（'sort'|'mark'|'jump'），600ms 窗口内等后继键
  pendingAt: 0
}

// 持久化配置回落（损坏即用默认）
try {
  const so = JSON.parse(localStorage.getItem('files.sort') || '{}')
  if (so.by === 'name' || so.by === 'mtime' || so.by === 'size') S.sort.by = so.by
  if (typeof so.dirsFirst === 'boolean') S.sort.dirsFirst = so.dirsFirst
} catch {
  S.sort = { by: 'name', dirsFirst: true }
}
try {
  const bm = JSON.parse(localStorage.getItem('files.bookmarks') || '{}')
  if (bm && typeof bm === 'object') S.bookmarks = bm
} catch {
  S.bookmarks = {}
}

// ── DOM ──
// 合成页只有一个空 body：全部结构由本模块构建。样式经 <link> 引入同目录
// style.css（tmplug:// 静态服务，CSP style-src 'self' 放行）
const cssLink = document.createElement('link')
cssLink.rel = 'stylesheet'
cssLink.href = new URL('style.css', import.meta.url).href
document.head.appendChild(cssLink)

document.body.innerHTML = `
  <div id="pathbar">
    <button id="back" disabled>←</button>
    <button id="forward" disabled>→</button>
    <button id="up">↑</button>
    <button id="path"><bdi dir="ltr"></bdi></button>
    <button id="search"><svg width="14" height="14" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" fill="none" aria-hidden="true"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg></button>
    <button id="follow"></button>
    <button id="refresh">↻</button>
  </div>
  <div id="list" tabindex="-1"><div id="spacer"></div><div id="empty" hidden></div></div>
  <div id="preview"></div>
  <div id="inputline">
    <span class="il-label"></span><input spellcheck="false" autocomplete="off" />
  </div>
  <div id="status">
    <span class="msg" role="status"></span>
    <button id="help" aria-controls="hints" aria-expanded="false"></button>
    <span id="hints" class="hint" hidden></span>
  </div>
`

const $ = (id) => document.getElementById(id)
const elList = $('list')
const elSpacer = $('spacer')
const elEmpty = $('empty')
const elPreview = $('preview')
const elPath = $('path')
const elInputLine = $('inputline')
const elInput = elInputLine.querySelector('input')
const elLabel = elInputLine.querySelector('.il-label')
const elStatus = $('status')
const elMsg = elStatus.querySelector('.msg')

// ── 工具 ──
function quotePath(p) {
  // POSIX 单引号转义（与宿主拖拽填路径同一条口径）：'\'' 拼接
  return "'" + String(p).replace(/'/g, "'\\''") + "'"
}

function joinPath(dir, name) {
  return dir === '/' ? '/' + name : dir + '/' + name
}

function parentOf(p) {
  if (p === '/') return null
  const i = p.lastIndexOf('/')
  return i <= 0 ? '/' : p.slice(0, i)
}

function baseName(p) {
  return p.slice(p.lastIndexOf('/') + 1) || '/'
}

function fmtSize(n) {
  if (n <= 0) return '0'
  const units = ['B', 'K', 'M', 'G', 'T']
  let u = 0
  let v = n
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024
    u++
  }
  return (u === 0 ? v : v.toFixed(1)) + units[u]
}

// 条目的绝对路径：普通视图 = cwd/name，find 结果视图条目自带 abs
function absOf(e) {
  return e.abs || joinPath(S.cwd, e.name)
}

// 批量操作的目标：有勾选即整批，否则回落光标行
function targets() {
  if (S.selected.size) return [...S.selected]
  const e = S.filtered[S.sel]
  return e ? [absOf(e)] : []
}

function setMsg(text, isErr) {
  S.msg = text
  S.err = !!isErr
  renderStatus()
}

// 模糊匹配：大小写不敏感子序列，返回命中下标（null = 不命中；空查询命中一切）
function fuzzy(name, q) {
  if (!q) return []
  const n = name.toLowerCase()
  const t = q.toLowerCase()
  const hits = []
  let j = 0
  for (let i = 0; i < n.length && j < t.length; i++) {
    if (n[i] === t[j]) {
      hits.push(i)
      j++
    }
  }
  return j === t.length ? hits : null
}

// ── 渲染 ──
function renderPath() {
  if (S.findResults) {
    elPath.firstElementChild.textContent = '「' + S.findResults.q + '」@ ' + S.findResults.root
    elPath.title = S.findResults.root
  } else {
    elPath.firstElementChild.textContent = S.cwd
    elPath.title = S.cwd
  }
  $('follow').classList.toggle('on', S.follow)
  $('follow').setAttribute('aria-pressed',String(S.follow))
  $('back').disabled = S.histAt <= 0
  $('forward').disabled = S.histAt + 1 >= S.hist.length
  $('up').disabled = S.cwd === '/'
  elPath.setAttribute('aria-label',tr('直达路径 (:)') + ' · ' + elPath.title)
}

function applyFilter() {
  let list = S.entries
  if (!S.showHidden) list = list.filter((e) => e.name === S.revealed || !e.name.startsWith('.'))
  if (S.filter) {
    list = list.filter((e) => fuzzy(e.name, S.filter) !== null)
  }
  // 排序：目录优先（可关）+ 名称/修改时间/大小（时间与大小取新/大优先，
  // 平手回退名称自然序）。大小比较时目录按 0 计——dirent 的 4096 是文件
  // 系统块大小不是内容体量（UI 也不显示目录大小），按它排序会淹没小文件
  const by = S.sort.by
  const szOf = (e) => (e.kind === 'dir' ? 0 : e.size)
  list = [...list].sort((a, b) => {
    if (S.sort.dirsFirst) {
      const ad = a.kind === 'dir' ? 0 : 1
      const bd = b.kind === 'dir' ? 0 : 1
      if (ad !== bd) return ad - bd
    }
    if (by === 'mtime') {
      const d = b.mtime - a.mtime
      if (d) return d
    } else if (by === 'size') {
      const d = szOf(b) - szOf(a)
      if (d) return d
    }
    return a.name.localeCompare(b.name, undefined, { numeric: true })
  })
  S.filtered = list
  if (S.sel >= list.length) S.sel = Math.max(0, list.length - 1)
}

function renderList() {
  const n = S.filtered.length
  // 空态遮罩：目录真空或有过滤词但零命中。文案区分两种情形——注意 CSS 必须
  // 有 #empty[hidden]{display:none} 兜底，否则 #empty 的 display:flex 会压过
  // hidden 属性的 UA 样式，遮罩永远显示（首个真实使用反馈的堆叠/误显缺陷之一）
  elEmpty.hidden = n !== 0
  elEmpty.textContent = S.filter ? tr('无匹配') : tr('空目录')
  elSpacer.style.height = (n * ROW_H) + 'px'
  renderVisible()
}

function renderVisible() {
  const h = elList.clientHeight || 0
  const top = Math.max(0, Math.floor(elList.scrollTop / ROW_H) - OVERSCAN)
  const bottom = Math.min(S.filtered.length, Math.ceil((elList.scrollTop + h) / ROW_H) + OVERSCAN)
  // 只遍历现有可见节点。倒序插入时下一个锚点已经确定，跳到万项目录末尾也无需逐项查 DOM。
  const existing = new Map()
  for (const row of elList.querySelectorAll('.row')) {
    const i = Number(row.dataset.i)
    if (i < top || i >= bottom) row.remove()
    else existing.set(i, row)
  }
  let anchor = elEmpty
  for (let i = bottom - 1; i >= top; i--) {
    let row = existing.get(i)
    if (row) updateRow(row, i)
    else row = elList.insertBefore(buildRow(i), anchor)
    anchor = row
  }
}

function buildRow(i) {
  const row = document.createElement('div')
  row.className = 'row'
  row.addEventListener('click', () => {
    elList.focus({ preventScroll: true })
    if (S.sel === i) return
    S.sel = i
    renderVisible()
    schedulePreview()
  })
  row.addEventListener('dblclick', () => {
    S.sel = i
    activateSel()
  })
  updateRow(row, i)
  return row
}

// 预览和列表使用同一分类。只在虚拟行换类型时更新图标。
const fileIcons = {
  dir: 'M2 6a2 2 0 0 1 2-2h6l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2zM2 10h20',
  image: 'M3 3h18v18H3zM3 17l6-6 4 4 2-2 6 6M16 7a1.5 1.5 0 1 0 .1 0',
  html: 'M7 6l-6 6 6 6m10-12 6 6-6 6M14 3l-4 18',
  json: 'M9 3H7q-1 0-1 3v3q0 3-3 3 3 0 3 3v3q0 3 1 3h2m6 0h2q1 0 1-3v-3q0-3 3-3-3 0-3-3V6q0-3-1-3h-2',
  markdown: 'M2 5h20v14H2zM6 15V9l3 4 3-4v6m5-6v6m-2-2 2 2 2-2',
  symlink: 'M5 18v-4a5 5 0 0 1 5-5h10m-6-5 6 5-6 5',
  text: 'M5 3h9l5 5v13H5zM14 3v6h5m-10 4h6m-6 4h5'
}

function updateRow(row, i) {
  const e = S.filtered[i]
  if (!e) {
    row.remove()
    return
  }
  row.dataset.i = i
  // 虚拟滚动的行是绝对定位元素：top 必须显式按行号落，否则全部叠在静态
  // 位置顶端（首个真实使用反馈的文字堆叠缺陷——状态快照断言照不见）
  row.style.top = (i * ROW_H) + 'px'
  // 勾选标记（含可视模式实时区间）；剪切项整行淡显 + 删除线
  const abs = absOf(e)
  const marked = S.selected.has(abs) || inVisualRange(i)
  const cut = !!S.clip && S.clip.mode === 'cut' && S.clip.paths.indexOf(abs) >= 0
  row.className =
    'row ' +
    (e.kind === 'dir' ? 'dir' : e.kind === 'symlink' ? 'link' : '') +
    (i === S.sel ? ' sel' : '') +
    (marked ? ' marked' : '') +
    (cut ? ' cut' : '')
  const mk = row.querySelector('.mk') || makeChild(row, 'span', 'mk')
  mk.textContent = marked ? '✓' : ''
  const icon = row.querySelector('.file-icon') || makeChild(row, 'span', 'file-icon')
  const type = e.kind === 'file' ? fileType(e.name) : e.kind
  if (icon.dataset.type !== type) {
    icon.dataset.type = type
    icon.setAttribute('aria-hidden', 'true')
    icon.innerHTML = '<svg width="15" height="15" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round" fill="none"><path d="' + (fileIcons[type] || fileIcons.text) + '"/></svg>'
  }
  const hits = S.filter ? fuzzy(e.name, S.filter) : null
  const nm = row.querySelector('.nm') || makeChild(row, 'span', 'nm')
  nm.innerHTML = ''
  if (hits && hits.length) {
    let prev = 0
    for (const h of hits) {
      if (h > prev) nm.appendChild(document.createTextNode(e.name.slice(prev, h)))
      const m = document.createElement('mark')
      m.textContent = e.name[h]
      nm.appendChild(m)
      prev = h + 1
    }
    nm.appendChild(document.createTextNode(e.name.slice(prev)))
  } else {
    nm.textContent = e.name
  }
  const sz = row.querySelector('.sz') || makeChild(row, 'span', 'sz')
  sz.textContent = e.kind === 'dir' ? '' : fmtSize(e.size)
}

function makeChild(row, tag, cls) {
  const c = document.createElement(tag)
  c.className = cls
  row.appendChild(c)
  return c
}

function ensureVisible() {
  const y0 = S.sel * ROW_H
  const y1 = y0 + ROW_H
  if (y0 < elList.scrollTop) elList.scrollTop = y0
  else if (y1 > elList.scrollTop + elList.clientHeight) {
    elList.scrollTop = y1 - elList.clientHeight
  }
}

elList.addEventListener('scroll', renderVisible)

// ── 预览 ──
const preview = createPreview(elPreview, tm.fs, tr, fmtSize, elList, ensureVisible, tm.panel.copyText)
new ResizeObserver(renderVisible).observe(elList)

function schedulePreview(reveal = false) {
  const entry = S.filtered[S.sel]
  preview.select(entry, entry && absOf(entry), { reveal })
}

// Both the path input and a terminal click use the same permission-gated navigation.
async function revealPath(path, fromLink = false) {
  const seq = ++S.listSeq
  if (fromLink) {
    S.confirmTrash = null
    if (!$('hints').hidden) toggleHelp()
    hideInput()
  }
  try {
    const st = await tm.fs.stat(path)
    if (seq !== S.listSeq) return
    if (st.kind === 'dir') return loadDir(st.path)
    return loadDir(parentOf(st.path), { select: baseName(st.path), target: st, fromLink })
  } catch (err) {
    if (seq === S.listSeq) setMsg(tr('无法打开 {0}：{1}', path, String(err.message || err)), true)
  }
}

tm.on('files-reveal', (path) => revealPath(path, true))

// ── 目录加载 ──
async function loadDir(path, opts) {
  const seq = ++S.listSeq
  try {
    const r = await tm.fs.list(path)
    if (seq !== S.listSeq) return
    if (opts?.target && !r.entries.some((e) => e.name === opts.select)) {
      // The directory may be truncated. Never silently preview the first unrelated entry.
      if (!r.truncated) throw Error('ENOENT')
      r.entries[r.entries.length - 1] = { ...opts.target, name: opts.select }
    }
    S.cwd = r.path
    S.entries = r.entries
    if (!opts?.keepFilter) S.revealed = opts?.target ? opts.select : null
    // 导航（进入/返回/跳转）即退出查找结果视图与可视模式；过滤清回全量，
    // 刷新（keepFilter）保留过滤词
    S.findResults = null
    S.visual = null
    S.pendingPrefix = null
    if (!(opts && opts.keepFilter)) {
      S.filter = ''
      S.mode = null
      hideInput()
    }
    S.sel = 0
    applyFilter()
    if (opts?.select) S.sel = Math.max(0, S.filtered.findIndex((e) => e.name === opts.select))
    renderList()
    schedulePreview(opts?.fromLink)
    // 导航历史：用户主动导航才入栈（跟随终端/刷新不污染）；跳到与当前位置
    // 相同的路径不重复入栈
    if (!(opts && (opts.noHistory || opts.fromHistory))) {
      if (S.hist[S.histAt] !== r.path) {
        S.hist = S.hist.slice(0, S.histAt + 1)
        S.hist.push(r.path)
        if (S.hist.length > 100) S.hist.shift()
        S.histAt = S.hist.length - 1
      }
    }
    if (opts?.fromHistory) S.histAt=opts.historyIndex
    renderPath()
    if (r.truncated) setMsg(tr('目录过大，仅显示前 {0} 项', r.entries.length))
    else if (!(opts && opts.quiet)) setMsg('')
    ensureVisible()
  } catch (err) {
    if (seq !== S.listSeq) return
    setMsg(tr('无法打开 {0}：{1}', path, String((err && err.message) || err)), true)
  }
}

async function reload() {
  const select = S.filtered[S.sel]?.name
  await loadDir(S.cwd, { select, quiet: true, keepFilter: true, noHistory: true })
}

// ── 行内输入（过滤/新建/改名/查找/直达路径）──
function showInput(mode, initial) {
  S.mode = mode
  S.confirmTrash = null
  elInputLine.classList.add('show')
  renderInputLabel(mode)
  elInput.value = initial || ''
  elInput.focus()
  if (mode !== 'filter') elInput.select()
}

function renderInputLabel(mode) {
  elLabel.textContent =
    mode === 'filter'
      ? tr('过滤:')
      : mode === 'newfile'
        ? tr('新建:')
        : mode === 'rename'
          ? tr('改名:')
          : mode === 'goto'
            ? tr('路径:')
            : tr('查找:')
}

function hideInput() {
  S.mode = null
  elInputLine.classList.remove('show')
  if (document.hasFocus()) elList.focus()
}

elInput.addEventListener('input', () => {
  if (S.mode === 'filter') {
    S.filter = elInput.value
    S.sel = 0
    applyFilter()
    renderList()
    ensureVisible()
    schedulePreview()
    renderStatus()
  }
})
elInput.addEventListener('keydown', (ev) => {
  ev.stopPropagation()
  if (ev.isComposing) return
  if (ev.key === 'Escape') {
    if (S.mode === 'filter') {
      S.filter = ''
      applyFilter()
      renderList()
      schedulePreview()
      renderStatus()
    }
    hideInput()
  } else if (ev.key === 'Enter') {
    submitInput()
  }
})

function submitInput() {
  const v = elInput.value.trim()
  if (S.mode === 'newfile' && v) {
    const isDir = v.endsWith('/')
    const name = isDir ? v.slice(0, -1) : v
    if (!name || name.includes('/')) {
      setMsg(tr('名称不能为空或含 /'), true)
      return
    }
    const path = joinPath(S.cwd, name)
    const p = isDir ? tm.fs.mkdir(path) : tm.fs.create(path)
    p.then(() => loadDir(S.cwd, { select: name, quiet: true }).then(() => setMsg(tr('已创建 {0}', name))))
      .catch((err) => {
        const reason = String((err && err.message) || err)
        setMsg(reason === 'EEXIST' ? tr('已存在同名文件或目录，未覆盖 {0}', name) : tr('创建失败：{0}', reason), true)
      })
    hideInput()
  } else if (S.mode === 'rename' && v && S.renameFrom) {
    if (v.includes('/')) {
      setMsg(tr('名称不能含 /'), true)
      return
    }
    // 搜索结果的父目录不一定是当前浏览目录，异步完成前也可能再次改名。
    const from = S.renameFrom
    const parent = parentOf(from)
    const to = joinPath(parent, v)
    const seq = S.listSeq
    tm.fs.rename(from, to).then(
      () => {
        if (S.selected.delete(from)) S.selected.add(to)
        if (seq !== S.listSeq) return
        setMsg(tr('已改名 {0} → {1}', baseName(from), v))
        void loadDir(parent, { select: v, quiet: true })
      },
      (err) => setMsg(tr('改名失败：{0}', String((err && err.message) || err)), true)
    )
    S.renameFrom = null
    hideInput()
  } else if (S.mode === 'goto' && v) {
    hideInput()
    if (!v.startsWith('/')) {
      setMsg(tr('路径须以 / 开头（绝对路径）'), true)
      return
    }
    void revealPath(v)
  } else if (S.mode === 'find') {
    hideInput()
    if (v) runFind(v)
  } else {
    // filter：保留过滤退出输入（再打字继续追加），Esc 才清除
    hideInput()
  }
}

// ── 递归查找（结果视图）──
function runFind(q) {
  const seq = ++S.listSeq
  setMsg(tr('查找「{0}」…', q))
  tm.fs
    .find(S.cwd, q)
    .then((r) => {
      if (seq !== S.listSeq) return
      S.findResults = { root: r.root, q, truncated: r.truncated }
      S.filter = ''
      S.sel = 0
      // 结果条目：name 为相对路径（展示），abs 为绝对路径（导航/预览/批量
      // 操作统一走 absOf）
      S.filtered = r.items.map((it) => ({
        name: it.rel,
        kind: it.kind,
        size: it.size,
        mtime: it.mtime,
        abs: joinPath(r.root, it.rel)
      }))
      renderPath()
      renderList()
      schedulePreview()
      renderStatus()
      setMsg(r.truncated ? tr('结果过多已截断，请收窄关键词') : '')
    })
    .catch((err) => {
      if (seq === S.listSeq) setMsg(tr('查找失败：{0}', String((err && err.message) || err)), true)
    })
}

function exitFind() {
  S.findResults = null
  applyFilter()
  renderPath()
  renderList()
  schedulePreview()
  renderStatus()
}

// ── 终端联动 ──
async function activeTerm() {
  const id = await tm.tabs.active()
  return id || null
}

async function yankPath() {
  const paths = targets()
  if (!paths.length) return
  const id = await activeTerm()
  if (!id) {
    setMsg(tr('没有活动标签'), true)
    return
  }
  tm.terminals.write(id, paths.map(quotePath).join(' ') + ' ')
  setMsg(tr('已贴入 {0} 个路径', paths.length))
}

async function cdHere() {
  const e = S.filtered[S.sel]
  // 选中目录 → cd 进该目录；光标在文件或目录为空 → cd 到当前浏览位置。
  // 「进入某目录后把终端带过来」是 c 最常见的用法，不应要求先 h 退出去选中
  const dir = e && e.kind === 'dir' ? joinPath(S.cwd, e.name) : S.cwd
  const id = await activeTerm()
  if (!id) {
    setMsg(tr('没有活动标签'), true)
    return
  }
  tm.terminals.write(id, 'cd ' + quotePath(dir) + '\r')
  setMsg(tr('已发送 cd {0}', baseName(dir)))
}

async function newTabHere() {
  const e = S.filtered[S.sel]
  const dir = e ? (e.kind === 'dir' ? joinPath(S.cwd, e.name) : S.cwd) : S.cwd
  try {
    await tm.tabs.create(undefined, dir)
    setMsg(tr('已在 {0} 打开新标签', dir))
  } catch (err) {
    setMsg(tr('打开失败：{0}', String((err && err.message) || err)), true)
  }
}

// ── 批量选择 ──
function inVisualRange(i) {
  if (S.visual == null) return false
  const a = Math.min(S.visual, S.sel)
  const b = Math.max(S.visual, S.sel)
  return i >= a && i <= b
}

function toggleMark() {
  const e = S.filtered[S.sel]
  if (!e) return
  const p = absOf(e)
  if (S.selected.has(p)) S.selected.delete(p)
  else S.selected.add(p)
  renderVisible()
  renderStatus()
}

function toggleSelectAll() {
  const all = S.filtered.map(absOf)
  if (all.length && all.every((p) => S.selected.has(p))) {
    all.forEach((p) => S.selected.delete(p))
  } else {
    all.forEach((p) => S.selected.add(p))
  }
  renderVisible()
  renderStatus()
}

function enterVisual() {
  if (!S.filtered.length) return
  S.visual = S.sel
  renderVisible()
  renderStatus()
}

function exitVisual(commit) {
  if (S.visual == null) return
  if (commit) {
    S.filtered.forEach((e, i) => {
      if (inVisualRange(i)) S.selected.add(absOf(e))
    })
  }
  S.visual = null
  renderVisible()
  renderStatus()
}

// ── 文件剪贴板（复制/剪切 → 粘贴）──
function yankFiles(mode) {
  const paths = targets()
  if (!paths.length) return
  S.clip = { mode, paths }
  renderVisible()
  renderStatus()
  setMsg(tr('{0}{1} 项（p 粘贴 · P 覆盖粘贴）', (mode === 'copy' ? tr('已复制 ') : tr('已剪切 ')), paths.length))
}

async function paste(overwrite) {
  if (!S.clip || !S.clip.paths.length) {
    setMsg(tr('剪贴板为空（Y 复制 / X 剪切）'), true)
    return
  }
  const clip = S.clip
  let done = 0
  let skipped = 0
  const failed = []
  for (const src of clip.paths) {
    const dst = joinPath(S.cwd, baseName(src))
    if (dst === src) {
      skipped++
      continue
    }
    try {
      if (clip.mode === 'copy') await tm.fs.copy(src, dst, { overwrite })
      else await tm.fs.move(src, dst, { overwrite })
      // 剪切后源路径已不存在（复制则保持 yazi 习惯不清选中）：选中集里
      // 清掉失效路径，粘贴产物不自动选中
      S.selected.delete(src)
      S.selected.delete(dst)
      done++
    } catch (err) {
      const m = String((err && err.message) || err)
      if (/exist/i.test(m)) skipped++
      else failed.push(baseName(src) + '：' + m)
    }
  }
  if (clip.mode === 'cut') S.clip = null
  await loadDir(S.cwd, { quiet: true, keepFilter: true, noHistory: true })
  const parts = [tr('已粘贴 {0} 项', done)]
  if (skipped) parts.push(tr('跳过已存在 {0} 项（P 覆盖）', skipped))
  if (failed.length) parts.push(tr('失败 {0} 项：{1}', failed.length, failed[0]))
  setMsg(parts.join(' · '), failed.length > 0)
}

// ── 排序 ──
function setSort(patch) {
  Object.assign(S.sort, patch)
  localStorage.setItem('files.sort', JSON.stringify(S.sort))
  applyFilter()
  renderList()
  schedulePreview()
  renderStatus()
}

// ── 导航历史 ──
function histGo(d) {
  const t = S.histAt + d
  if (t < 0 || t >= S.hist.length) {
    setMsg(d < 0 ? tr('已到最早位置') : tr('已到最新位置'))
    return
  }
  loadDir(S.hist[t], { fromHistory: true, historyIndex: t })
}

// ── 删除（回收站 + 确认条，整批）──
function askTrash() {
  const paths = targets()
  if (!paths.length) return
  S.confirmTrash = paths
  S.mode = null
  hideInput()
  renderStatus()
}

async function doTrash() {
  const paths = S.confirmTrash || []
  S.confirmTrash = null
  renderStatus()
  if (!paths.length) return
  let done = 0
  const failed = []
  for (const p of paths) {
    try {
      await tm.fs.trash(p)
      S.selected.delete(p)
      done++
    } catch (err) {
      failed.push(baseName(p) + '：' + String((err && err.message) || err))
    }
  }
  await loadDir(S.cwd, { quiet: true, keepFilter: true, noHistory: true })
  if (failed.length) setMsg(tr('部分删除失败：{0}', failed.join(' · ')), true)
  else setMsg(tr('已移入回收站 {0} 项', done))
}

// ── 状态条 ──
function renderStatus() {
  elStatus.classList.toggle('confirm', !!S.confirmTrash)
  elStatus.classList.toggle('err', !S.confirmTrash && S.err)
  if (S.confirmTrash) {
    elMsg.textContent =
      S.confirmTrash.length === 1
        ? tr('移入回收站：{0} ？（y 确认 / n 取消）', baseName(S.confirmTrash[0]))
        : tr('移入回收站：{0} 项？（y 确认 / n 取消）', S.confirmTrash.length)
  } else {
    const parts = []
    if (S.visual != null) parts.push(tr('可视选择（V 完成 · Esc 取消）'))
    else if (S.selected.size) parts.push(tr('已选 {0} 项', S.selected.size))
    if (S.clip) parts.push(tr('{0}{1} 项', (S.clip.mode === 'copy' ? tr('已复制 ') : tr('已剪切 ')), S.clip.paths.length))
    if (S.sort.by !== 'name' || !S.sort.dirsFirst) {
      parts.push(tr('排序:{0}{1}', (S.sort.by === 'name' ? tr('名称') : S.sort.by === 'mtime' ? tr('时间') : tr('大小')), (S.sort.dirsFirst ? tr('·目录优先') : '')))
    }
    if (S.findResults) parts.push(tr('查到 {0} 项（Esc 退出）', S.filtered.length))
    if (S.filter) parts.push(tr('过滤「{0}」· {1}/{2} 项', S.filter, S.filtered.length, S.entries.length))
    if (S.msg) parts.push(S.msg)
    elMsg.textContent = parts.join(' · ') || tr('共 {0} 项', S.filtered.length)
  }
}

// ── 键位 ──
function moveSel(delta) {
  const n = S.filtered.length
  if (!n) return
  S.sel = Math.min(n - 1, Math.max(0, S.sel + delta))
  renderVisible()
  ensureVisible()
  schedulePreview()
}

function activateSel() {
  const e = S.filtered[S.sel]
  if (!e) return
  if (S.findResults) {
    // 查找结果视图：目录（或指向目录的链接）进入；文件跳父目录并选中
    const p = absOf(e)
    if (e.kind === 'dir' || e.kind === 'symlink') {
      loadDir(p)
    } else {
      loadDir(parentOf(p), { select: baseName(p) })
    }
    return
  }
  if (e.kind === 'dir' || e.kind === 'symlink') {
    // 目录（或指向目录的链接）尝试进入；链接坏/指向文件则由 list 报错兜底
    loadDir(absOf(e))
  } else {
    preview.toggleFull()
  }
}

function goUp() {
  const p = parentOf(S.cwd)
  if (!p) return
  loadDir(p, { select: baseName(S.cwd) })
}

document.addEventListener('keydown', (ev) => {
  // 输入模式与确认条优先（elInput 的 keydown 已 stopPropagation，这里只在
  // 非输入焦点时到达；确认条是 status 呈现，键盘仍走全局）
  if (S.confirmTrash) {
    if (ev.key === 'y' || ev.key === 'Y' || ev.key === 'Enter') {
      ev.preventDefault()
      void doTrash()
    } else if (ev.key === 'n' || ev.key === 'N' || ev.key === 'Escape') {
      ev.preventDefault()
      S.confirmTrash = null
      renderStatus()
    }
    return
  }
  if (ev.target instanceof HTMLButtonElement && (ev.key === 'Enter' || ev.key === ' ')) return
  if (ev.key === 'Escape' && !$('hints').hidden) {
    ev.preventDefault()
    toggleHelp()
    return
  }
  if (ev.key === 'Escape' && preview.expanded) {
    ev.preventDefault()
    preview.toggleFull()
    return
  }
  // Ctrl/Cmd+A 全选/清空（输入框内不到这里：elInput 已 stopPropagation，
  // 浏览器原生全选保留）
  if ((ev.ctrlKey || ev.metaKey) && !ev.altKey && (ev.key === 'a' || ev.key === 'A')) {
    ev.preventDefault()
    toggleSelectAll()
    return
  }
  if (ev.ctrlKey || ev.metaKey || ev.altKey) return
  const k = ev.key
  // 前缀序列（600ms 窗口）：, 排序 · m 设置书签 · ' 跳书签；不认识的后继键
  // 落回常规处理
  if (S.pendingPrefix && Date.now() - S.pendingAt < 600) {
    const what = S.pendingPrefix
    S.pendingPrefix = null
    if (what === 'sort' && (k === 'n' || k === 'm' || k === 's' || k === 'd')) {
      ev.preventDefault()
      if (k === 'n') setSort({ by: 'name' })
      else if (k === 'm') setSort({ by: 'mtime' })
      else if (k === 's') setSort({ by: 'size' })
      else setSort({ dirsFirst: !S.sort.dirsFirst })
      setMsg(tr('排序：{0}{1}', (S.sort.by === 'name' ? tr('名称') : S.sort.by === 'mtime' ? tr('修改时间') : tr('大小')), (S.sort.dirsFirst ? tr(' · 目录优先') : '')))
      return
    }
    if (what === 'mark' && /^[a-zA-Z0-9]$/.test(k)) {
      ev.preventDefault()
      S.bookmarks[k] = S.cwd
      localStorage.setItem('files.bookmarks', JSON.stringify(S.bookmarks))
      setMsg(tr('书签 «{0}» → {1}', k, S.cwd))
      return
    }
    if (what === 'jump' && /^[a-zA-Z0-9]$/.test(k)) {
      ev.preventDefault()
      const p = S.bookmarks[k]
      if (p) loadDir(p)
      else setMsg(tr('无书签 «{0}»', k), true)
      return
    }
  } else {
    S.pendingPrefix = null
  }
  if (k === 'j' || k === 'ArrowDown') {
    ev.preventDefault()
    moveSel(1)
  } else if (k === 'k' || k === 'ArrowUp') {
    ev.preventDefault()
    moveSel(-1)
  } else if (k === 'g') {
    const now = Date.now()
    if (now - S.lastG < 500) {
      ev.preventDefault()
      S.lastG = 0
      S.sel = 0
      renderVisible()
      ensureVisible()
      schedulePreview()
    } else {
      S.lastG = now
    }
  } else if (k === 'G' || k === 'End') {
    ev.preventDefault()
    S.sel = Math.max(0, S.filtered.length - 1)
    renderVisible()
    ensureVisible()
    schedulePreview()
  } else if (k === 'Home') {
    ev.preventDefault()
    S.sel = 0
    renderVisible()
    ensureVisible()
    schedulePreview()
  } else if (k === 'Enter' || k === 'l' || k === 'ArrowRight') {
    ev.preventDefault()
    activateSel()
  } else if (k === 'h' || k === 'ArrowLeft' || k === 'Backspace') {
    ev.preventDefault()
    goUp()
  } else if (k === 'r') {
    ev.preventDefault()
    reload().then(() => setMsg(tr('已刷新')))
  } else if (k === '.') {
    ev.preventDefault()
    S.revealed = null
    S.showHidden = !S.showHidden
    localStorage.setItem('files.showHidden', S.showHidden ? '1' : '0')
    applyFilter()
    renderList()
    schedulePreview()
    setMsg(S.showHidden ? tr('显示隐藏文件') : tr('隐藏点文件'))
  } else if (k === 'y') {
    ev.preventDefault()
    void yankPath()
  } else if (k === 'c') {
    ev.preventDefault()
    void cdHere()
  } else if (k === 't') {
    ev.preventDefault()
    void newTabHere()
  } else if (k === 'a') {
    ev.preventDefault()
    showInput('newfile', '')
  } else if (k === 'F2') {
    ev.preventDefault()
    const e = S.filtered[S.sel]
    if (e) {
      S.renameFrom = absOf(e)
      showInput('rename', baseName(S.renameFrom))
    }
  } else if (k === 'x' || k === 'Delete') {
    ev.preventDefault()
    askTrash()
  } else if (k === ' ') {
    ev.preventDefault()
    toggleMark()
  } else if (k === 'v') {
    ev.preventDefault()
    enterVisual()
  } else if (k === 'V') {
    ev.preventDefault()
    exitVisual(true)
  } else if (k === 'Y') {
    ev.preventDefault()
    yankFiles('copy')
  } else if (k === 'X') {
    ev.preventDefault()
    yankFiles('cut')
  } else if (k === 'p') {
    ev.preventDefault()
    void paste(false)
  } else if (k === 'P') {
    ev.preventDefault()
    void paste(true)
  } else if (k === ',') {
    ev.preventDefault()
    S.pendingPrefix = 'sort'
    S.pendingAt = Date.now()
  } else if (k === 'm') {
    ev.preventDefault()
    S.pendingPrefix = 'mark'
    S.pendingAt = Date.now()
  } else if (k === "'") {
    ev.preventDefault()
    S.pendingPrefix = 'jump'
    S.pendingAt = Date.now()
  } else if (k === 's') {
    ev.preventDefault()
    showInput('find', '')
  } else if (k === ':') {
    ev.preventDefault()
    showInput('goto', S.cwd)
  } else if (k === 'H') {
    ev.preventDefault()
    histGo(-1)
  } else if (k === 'L') {
    ev.preventDefault()
    histGo(1)
  } else if (k === '/') {
    ev.preventDefault()
    showInput('filter', S.filter)
  } else if (k === 'Escape') {
    ev.preventDefault()
    if (S.visual != null) {
      exitVisual(false)
    } else if (S.filter) {
      S.filter = ''
      applyFilter()
      renderList()
      schedulePreview()
      renderStatus()
    } else if (S.findResults) {
      exitFind()
    } else {
      tm.panel.close()
    }
  } else if (k.length === 1 && !ev.repeat && S.visual == null) {
    // 直接打字进入过滤（yazi 习惯：免按 /）；追加到现有词。被动作占用的
    // 字母（v/Y/X/p/P/m/s 等）从这里让位，过滤用 / 显式进入
    ev.preventDefault()
    showInput('filter', S.filter + k)
    elInput.setSelectionRange(elInput.value.length, elInput.value.length)
  }
})

// ── 路径行按钮 ──
function toggleHelp() {
  const hints = $('hints')
  hints.hidden = !hints.hidden
  $('help').setAttribute('aria-expanded', String(!hints.hidden))
  ensureVisible()
}

$('help').addEventListener('click', toggleHelp)
$('back').onclick = () => histGo(-1)
$('forward').onclick = () => histGo(1)
$('search').onclick = () => showInput('filter', S.filter)
elPath.onclick = () => showInput('goto', S.cwd)
$('up').addEventListener('click', goUp)
$('refresh').addEventListener('click', () => {
  reload().then(() => setMsg(tr('已刷新')))
})
$('follow').addEventListener('click', () => {
  S.follow = !S.follow
  localStorage.setItem('files.followTerm', S.follow ? '1' : '0')
  renderPath()
  if (S.follow) void followTermCwd()
})

// ── 跟随活动终端（尽力而为：终端消失/后端未就绪静默）──
async function followTermCwd(id) {
  const seq = S.listSeq
  try {
    const termId = id || (await tm.tabs.active())
    if (!termId) return
    const cwd = await tm.terminals.cwd(termId)
    if (seq === S.listSeq && cwd && S.follow && cwd !== S.cwd) {
      // 跟随是后台漂移不是用户导航：不进历史栈
      await loadDir(cwd, { quiet: true, noHistory: true })
      setMsg(tr('已跟随终端 → {0}', cwd))
    }
  } catch {
    // 静默
  }
}

tm.on('tab-activated', (e) => {
  if (S.follow && e && e.id) void followTermCwd(e.id)
})

// ── 主题适配 ──
async function applyColors() {
  try {
    const colors = await tm.ui.colors()
    const root = document.documentElement
    for (const [key, v] of Object.entries(colors || {})) {
      root.style.setProperty('--' + key, v)
    }
  } catch {
    // 主题拉取失败保持默认色
  }
}

tm.on('scheme-changed', () => {
  void applyColors()
})

function localize(language) {
  if (document.documentElement.lang === language) return
  document.documentElement.lang = language
  $('back').title = tr('后退 (H)')
  $('forward').title = tr('前进 (L)')
  $('search').title = tr('过滤文件 (/)')
  $('up').title = tr('上一级 (h)')
  $('follow').title = tr('跟随活动终端的工作目录')
  $('follow').textContent = tr('跟随')
  $('refresh').title = tr('刷新 (r)')
  for(const id of ['up','back','forward','refresh','search','follow']) $(id).setAttribute('aria-label',$(id).title)
  $('help').textContent = tr('快捷键')
  renderPath()
  const hint = elStatus.querySelector('.hint')
  hint.textContent = tr('Enter 放大预览 · Esc 返回列表') + ' · ' + tr('c cd 终端 · t 新标签 · y 贴路径 · / 过滤 · Space 选中 · Y/X 复制/剪切 · p 粘贴 · , 排序 · s 查找 · : 路径 · a 新建 · F2 改名 · x 删除')
  if (S.mode) renderInputLabel(S.mode)
  renderList()
  renderStatus()
  preview.localize()
}

tm.on('language-changed', ({ language }) => localize(language))

// ── 启动 ──
void applyColors()
;(async () => {
  const initial = await tm.ui.language().catch(() => 'zh-CN')
  if (!document.documentElement.lang) localize(initial)
  // 初始目录：活动终端的工作目录（面板语境下最相关的位置），拿不到回退根
  let start = '/'
  try {
    const id = await tm.tabs.active()
    if (id) start = (await tm.terminals.cwd(id)) || '/'
  } catch {
    // 无标签/后端未就绪
  }
  if (S.listSeq === 0) await loadDir(start)
})()
