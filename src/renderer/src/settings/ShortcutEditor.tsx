import { tr } from '../../../shared/i18n'
import { api } from '../app/api'
import { useRef, useState } from 'react'
import { actions, bindings, combo, sanitizeKeys, type Overrides, type Action } from '../../../shared/shortcuts'

import { keyChord } from '../commands/useShortcuts'

export function ShortcutEditor({ keys, update }: { keys: Overrides; update: (keys: Overrides) => void }) {
  const [editing, edit] = useState<Action>()
  const [error, warn] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const read = async (f: File) => {
    try {
      if (f.size > 65536) throw Error()
      const data = JSON.parse(await f.text())
      const parsed = sanitizeKeys(data.keys)
      if (data.version !== 1 || !data.keys || typeof data.keys !== 'object' || Array.isArray(data.keys) ||
        Object.entries(data.keys).some(([name, value]) => typeof value !== 'string' || parsed[name] !== value ||
          /^Shift\+.$/.test(value) || ['Ctrl+0', 'Ctrl+-'].includes(value))) throw Error()
      update(parsed)
      warn('')
    } catch { warn(tr('快捷键方案无效、过大或存在冲突，未修改设置。')) }
  }
  const change = (a: Action, key: string) => {
    const other = actions.find((b) => b !== a && key && combo(keys, b) === key)
    if (['Ctrl+0', 'Ctrl+-', 'Ctrl+='].includes(key)) {
      return warn(tr('该快捷键已用于窗口缩放'))
    }
    if (other) return warn(tr('该快捷键已用于「{0}」', tr(bindings[other][0])))
    if (key && (!sanitizeKeys({ ...keys, [a]: key })[a] || /^Shift\+.$/.test(key))) {
      return warn(tr('请使用包含 Ctrl 或 Alt 的组合键，或 Shift 加功能键'))
    }
    const next = { ...keys, [a]: key }
    if (key === bindings[a][1]) delete next[a]
    update(next)
    edit(undefined)
    warn('')
  }
  const numbers = actions.filter((a) => /^tab[1-9]$/.test(a))
  const numbered = numbers.every((a) => combo(keys, a) === 'Ctrl+' + a.slice(3))
  const toggleNumbers = () => {
    const next = { ...keys }
    for (const a of numbers) {
      const key = 'Ctrl+' + a.slice(3)
      if (!numbered && (combo(keys, a) && combo(keys, a) !== key ||
        actions.some((b) => a !== b && combo(keys, b) === key))) {
        return warn(tr('数字切换与已有快捷键冲突，请先调整「{0}」或 {1}', tr(bindings[a][0]), key))
      }
      if (numbered) delete next[a]
      else next[a] = key
    }
    warn('')
    update(next)
  }
  return <div className="shortcut-editor">
    <p>{tr('点击快捷键后按下新组合。Esc 取消录入，禁用后按键交给终端处理。')}</p>
    <div>
      <input ref={file} hidden type="file" accept=".json" onChange={(e) => {
        const f = e.currentTarget.files?.[0]
        e.currentTarget.value = ''
        if (f) void read(f)
      }} />
      <button className="perm-btn" onClick={() => file.current?.click()}>{tr('导入并替换当前方案')}</button>
      <button className="perm-btn" onClick={() => void api.saveText('keys', JSON.stringify({ version: 1, keys }, null, 2))
        .catch((e) => warn(String(e)))}>{tr('导出当前方案')}</button>
    </div>
    <label title={tr('开启后终端将收不到 Ctrl+2 等控制键')}>
      <input type="checkbox" data-numbered checked={numbered} onChange={toggleNumbers} />{tr('Ctrl+1 至 Ctrl+9 切换标签（默认透传给终端）')}</label>
    {actions.map((a) => <div key={a}>
      <span>{tr(bindings[a][0])}</span>
      <button className="perm-btn chord" id={editing === a ? 'recording-shortcut' : undefined} data-record={editing === a || undefined}
        onClick={(e) => { e.currentTarget.focus(); edit(a); warn('') }}
        onBlur={() => edit(undefined)}
        onKeyDown={(e) => {
          if (editing !== a) return
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'Escape') { edit(undefined); warn(''); return }
          if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return
          const key = keyChord(e.nativeEvent)
          if (key) change(a, key)
          else warn(tr('请按组合键'))
        }}>{editing === a ? tr('请按组合键…') : combo(keys, a) || tr('已禁用')}</button>
      <button className="perm-btn" onClick={() => change(a, '')}>{tr('禁用')}</button>
      <button className="perm-btn" onClick={() => change(a, bindings[a][1])}>{tr('默认')}</button>
    </div>)}
    {error && <p role="alert">{error}</p>}
    <button className="perm-btn" onClick={() => { update({}); warn('') }}>{tr('全部恢复默认')}</button>
  </div>
}
