const tm = termManager.init('task-notes')
const { t, el, feedback } = tm.panel.useKit(render)
const $ = (s) => document.querySelector(s)
document.body.innerHTML =
  '<header><h2></h2><button id="watch"></button></header><section><div class="split"><label class="grow" for="threshold"></label><input id="threshold" type="number" min="0" max="86400"></div><small></small></section><div class="segments"><button id="all"></button><button id="ok"></button><button id="failed"></button></div><div class="split"><output role="status" id="status"></output><button id="clear"></button><div class="tools" id="actions" hidden><button id="cancel"></button><button id="confirm" class="warn" aria-describedby="status"></button></div></div><div id="list" class="timeline"></div>'
let filter = 'all'
let rows = []
let pending = null
const matches = (r) => filter === 'all' || (filter === 'ok') === (r.code === 0)
const canWatch = tm.terminals.has('tasks')
let enabled = canWatch
const field = $('#threshold')
field.style.width = '84px'
field.value = '10'
try {
  field.value = String(tm.settings.get('seconds') ?? 10)
} catch {
  feedback(t('无法读取设置', 'Settings unavailable'))
}
field.onchange = () => {
  field.value = String(Math.min(86400, Math.max(0, Math.round(+field.value || 0))))
  try {
    tm.settings.set('seconds', +field.value)
  } catch {
    feedback(t('无法保存设置', 'Could not save'))
  }
}
$('#watch').onclick = () => {
  enabled = !enabled
  render()
}
$('#clear').onclick = () => {
  // Freeze the selection. Completions arriving during confirmation must survive.
  pending = new Set(rows.filter(matches))
  render()
  $('#cancel').focus()
}
function finishClear() {
  pending = null
  render()
  const target = $('#clear').disabled ? $('#' + filter) : $('#clear')
  target.focus()
}
$('#cancel').onclick = finishClear
$('#confirm').onclick = () => {
  if (!pending) return
  rows = rows.filter((r) => !pending.has(r))
  finishClear()
}
document.addEventListener(
  'keydown',
  (e) => {
    if (pending && !e.isComposing && e.key === 'Escape') {
      e.preventDefault()
      finishClear()
    }
  },
  true
)
tm.on('panel-visibility', ({ visible }) => {
  if (!visible && pending) {
    pending = null
    render()
  }
})
function render() {
  $('h2').textContent = t('任务通知', 'Task alerts')
  $('small').textContent = t(
    '依赖 OSC 133，后台监听最近 30 条，不记录命令内容。',
    'Requires OSC 133. Keeps 30 results in the background, without command text.'
  )
  $('label').textContent = t('提醒阈值（秒）', 'Alert after (seconds)')
  $('#watch').disabled = field.disabled = !canWatch
  $('#watch').textContent = enabled ? t('暂停', 'Pause') : t('继续监听', 'Resume')
  $('#watch').setAttribute('aria-pressed', String(enabled))
  const visible = rows.filter(matches)
  $('#clear').textContent =
    filter === 'all' ? t('清空全部', 'Clear all') : t('清除筛选结果', 'Clear filtered')
  $('#clear').disabled = !visible.length
  $('#clear').hidden = !!pending
  $('#actions').hidden = !pending
  $('#cancel').textContent = t('取消', 'Cancel')
  $('#confirm').textContent = t('确认清除', 'Confirm')
  const failed = rows.filter((r) => r.code !== 0).length
  for (const [id, title, count] of [
    ['all', t('全部', 'All'), rows.length],
    ['ok', t('成功', 'Passed'), rows.length - failed],
    ['failed', t('失败', 'Failed'), failed]
  ]) {
    const b = $('#' + id)
    b.textContent = title + ' ' + count
    b.setAttribute('aria-pressed', String(filter === id))
    b.onclick = () => {
      pending = null
      filter = id
      render()
    }
  }
  $('output').textContent = !enabled
    ? t('已暂停监听', 'Paused')
    : !rows.length
      ? t('暂无完成记录', 'No results yet')
      : !visible.length
        ? t('无匹配任务', 'No matches')
        : t('最近完成', 'Recent results')
  if (!canWatch)
    $('output').textContent = t('请在插件中心授权任务事件。', 'Grant task events in Plugin Center.')
  if (pending)
    $('output').textContent = t(
      '清除这 ' + pending.size + ' 条记录？',
      'Clear ' + pending.size + (pending.size === 1 ? ' result?' : ' results?')
    )
  $('#list').replaceChildren(
    ...visible.map((r) => {
      const div = el('div', r.code ? 'event failed' : 'event')
      const line = el('div', 'split')
      line.append(
        el('strong', r.code ? 'negative' : 'positive', r.code ? t('失败', 'Failed') : t('成功', 'Passed')),
        el('code', 'badge', r.seconds + ' s')
      )
      div.append(line, el('small', '', r.time + ' · ' + t('退出码 ', 'Exit ') + r.code))
      return div
    })
  )
}
tm.on('task-completed', (e) => {
  if (!enabled) return
  rows.unshift({ time: new Date().toTimeString().slice(0, 8), code: e.code, seconds: e.seconds })
  rows.length = Math.min(30, rows.length)
  if (e.seconds >= +field.value)
    void tm.notifications.show(
      t('任务完成，退出码 ', 'Task finished, exit ') + e.code + ' · ' + e.seconds + ' s'
    )
  render()
})
