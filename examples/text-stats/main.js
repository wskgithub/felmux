const tm = termManager.init('text-stats')
tm.panel.useTheme()
document.body.innerHTML = '<h2></h2><textarea maxlength="500000"></textarea><section></section>'
const area = document.querySelector('textarea')
let english = false
function update() {
  const s = area.value
  const values = [s ? s.split('\n').length : 0, Array.from(s).length, new TextEncoder().encode(s).length]
  const labels = english ? ['Lines', 'Code points', 'UTF-8 bytes'] : ['行数', '码点', 'UTF-8 字节']
  document.querySelector('section').replaceChildren(
    ...values.map((v, i) => {
      const p = document.createElement('p')
      p.textContent = labels[i] + ' · ' + v
      return p
    })
  )
}
function language(lang) {
  english = lang === 'en'
  document.querySelector('h2').textContent = english ? 'Text statistics' : '文本统计'
  area.placeholder = english ? 'Paste text here' : '在此粘贴文本'
  update()
}
area.oninput = update
tm.ui.language().then(language)
tm.on('language-changed', (e) => language(e.language))
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') tm.panel.close()
})
