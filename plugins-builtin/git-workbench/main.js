const tm = termManager.init('git-workbench')
const { t, el, feedback } = tm.panel.useKit(render)
const $ = (s) => document.querySelector(s)
document.body.innerHTML =
  '<header><h2></h2><button id="refresh"></button></header><section id="branch"><div class="split"><strong class="positive"></strong><span class="badge"></span></div><small></small></section><div class="segments"><button id="status"></button><button id="history"></button><button id="diff"></button></div><output role="status"></output><div id="view"></div>'
let view = 'status',
  snapshot,
  busy = false,
  visible = true,
  queued = false,
  nextRefresh = 0,
  error = false,
  limit = 100
const target = $('#view')
function changeLabel(code) {
  if (code === '??') return t('未跟踪', 'Untracked')
  if (code.includes('U') || code === 'AA' || code === 'DD') return t('冲突', 'Conflict')
  if (code[0] === ' ') return t('未暂存', 'Unstaged')
  if (code[1] === ' ') return t('已暂存', 'Staged')
  return t('部分暂存', 'Partially staged')
}
function changedFiles() {
  const rows = snapshot.changes
  if (!rows.length) return
  const card = el('section')
  for (const [i, item] of rows.slice(0, limit).entries()) {
    const row = el('div', 'row')
    const code = item.code
    const badge = el('code', /[DU]/.test(code) || code === 'AA' ? 'badge warn' : 'badge', code.trim())
    badge.title =
      t('暂存区 / 工作区', 'Index / Worktree') + ' · ' + item.code.replaceAll(' ', '–').split('').join(' / ')
    const detail = el('div', 'grow')
    const path = el('code', '', item.path)
    path.dir = 'auto'
    if (item.from) path.append(el('small', '', '← ' + item.from))
    detail.append(path, el('small', '', changeLabel(code)))
    row.append(badge, detail)
    if (!code.includes('D') && !item.path.endsWith('/')) {
      const open = el('button', '', t('预览', 'Preview'))
      open.setAttribute('aria-label', open.textContent + ' ' + item.path)
      open.onclick = async () => {
        if (!(await tm.insights.previewChange(i))) feedback(t('请刷新工作区', 'Refresh the worktree'))
      }
      row.append(open)
    }
    card.append(row)
  }
  target.append(card)
  if (limit < rows.length) {
    const more = el('button', '', t('显示更多', 'Show more'))
    more.onclick = () => {
      limit += 100
      render()
    }
    target.append(more)
  }
}
function commits() {
  if (!snapshot.history) return
  const list = el('div', 'timeline')
  for (const line of snapshot.history.split('\n')) {
    const entry = el('div', 'event')
    const i = line.indexOf(' ')
    entry.append(el('code', 'badge', line.slice(0, i)), ' ', line.slice(i + 1))
    list.append(entry)
  }
  target.append(list)
}
function changes() {
  if (!snapshot.diff) return
  const pre = el('pre', 'editor')
  const lines = snapshot.diff.split('\n', 2001)
  for (const text of lines.slice(0, 2000)) {
    const cls = text.startsWith('+') ? 'positive' : text.startsWith('-') ? 'negative' : 'muted'
    pre.append(el(/^(diff |@@)/.test(text) ? 'strong' : 'span', cls, text + '\n'))
  }
  target.append(pre)
  if (lines.length > 2000) target.append(el('small', 'warn', t('仅显示前 2000 行', 'First 2,000 lines only')))
}
function render() {
  $('h2').textContent = t('Git 工作台', 'Git workbench')
  $('#refresh').textContent = busy ? t('读取中…', 'Reading…') : t('刷新', 'Refresh')
  $('#refresh').disabled = busy
  $('#branch').hidden = !snapshot
  if (snapshot) {
    $('strong').textContent = snapshot.status
      .replace(/^## /, '')
      .replace(/^(No commits yet on |Initial commit on )/, '')
    $('.badge').textContent = snapshot.status.startsWith('## ')
      ? snapshot.changes.length + t(' 项改动', ' changes')
      : '…'
    $('small').textContent =
      view === 'diff'
        ? t('与 HEAD 比较，不含未跟踪文件', 'Against HEAD, excluding untracked files')
        : t('切换目录后请刷新', 'Refresh after changing directories')
  }
  const names = { status: t('工作区', 'Status'), history: t('提交', 'History'), diff: t('差异', 'Diff') }
  for (const [key, name] of Object.entries(names)) {
    const btn = $('#' + key)
    btn.textContent = name
    btn.setAttribute('aria-pressed', String(view === key))
    btn.onclick = () => {
      view = key
      render()
    }
  }
  target.replaceChildren()
  const output = $('output')
  output.textContent = ''
  if (error)
    output.textContent = t(
      '请进入 Git 仓库，确认已安装 Git 并授权后刷新。',
      'Open a repository, check Git and permissions, then refresh.'
    )
  else if (busy || !snapshot) return
  else if (snapshot[view] === '… [256 KiB]')
    output.textContent = t('内容超过 256 KiB，请在终端查看。', 'Over 256 KiB. Inspect in the terminal.')
  else {
    if (view === 'status') changedFiles()
    if (view === 'history') commits()
    if (view === 'diff') changes()
    if (!target.childElementCount)
      output.textContent =
        view === 'status'
          ? t('工作区干净', 'Working tree clean')
          : view === 'diff'
            ? t('没有差异', 'No differences')
            : t('暂无提交', 'No commits yet')
  }
  output.className = output.textContent ? 'empty' : ''
}
async function refresh() {
  if (busy) {
    queued = true
    return
  }
  limit = 100
  busy = true
  error = false
  render()
  try {
    // The host rate-limits repository reads. A second click or a quick
    // panel switch should wait for the next slot, not report a missing repo.
    const wait = nextRefresh - performance.now()
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, Math.ceil(wait)))
    if (!visible) return
    queued = false
    snapshot = await tm.insights.git()
  } catch {
    error = true
    snapshot = undefined
  } finally {
    nextRefresh = performance.now() + 500
    busy = false
    if (visible && queued) void refresh()
    else render()
  }
}
$('#refresh').onclick = refresh
tm.on('panel-visibility', (e) => {
  visible = e.visible
  if (visible) refresh()
  else queued = false
})
refresh()
