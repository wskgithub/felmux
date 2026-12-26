const tm = termManager.init('focus-timer')
tm.panel.useTheme()
document.body.innerHTML =
  '<h2></h2><output></output><input type="number" min="1" max="180" value="25"><button id="start"></button><button id="reset"></button>'
const el = (selector) => document.querySelector(selector)
const input = el('input')
let end = 0,
  timer,
  seconds = 1500,
  en = false
const tick = () => {
  if (end) seconds = Math.max(0, Math.ceil((end - Date.now()) / 1000))
  const time = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  el('output').textContent = time
  if (end)
    tm.statusbar.setItem('focus', { text: seconds ? '◷ ' + time : en ? 'Session complete' : '专注完成' })
  if (!seconds) {
    end = 0
    clearInterval(timer)
  }
  input.disabled = !!end
  el('#start').textContent = end ? (en ? 'Pause' : '暂停') : en ? 'Start' : '开始'
}
function reset() {
  clearInterval(timer)
  end = 0
  seconds = Math.min(180, Math.max(1, Math.floor(+input.value) || 25)) * 60
  tm.statusbar.setItem('focus', null)
  tick()
}
input.onchange = reset
el('#reset').onclick = reset
el('#start').onclick = () => {
  if (end) {
    clearInterval(timer)
    end = 0
    tm.statusbar.setItem('focus', null)
  } else {
    if (!seconds) reset()
    end = Date.now() + seconds * 1000
    timer = setInterval(tick, 1000)
  }
  tick()
}
function render(lang) {
  en = lang === 'en'
  el('h2').textContent = en ? 'Focus timer' : '专注计时器'
  input.setAttribute('aria-label', en ? 'Minutes' : '分钟')
  el('#reset').textContent = en ? 'Reset' : '重置'
  tick()
}
tm.ui.language().then(render)
tm.on('language-changed', (e) => render(e.language))
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') tm.panel.close()
})
