import { tr } from '../../../shared/i18n'
import { useState } from 'react'
import { connectionError, type SshConnection } from '../../../shared/ssh'

function blank(): SshConnection {
  return { id: 'ssh-' + crypto.randomUUID(), name: '', host: '', user: '', port: '', keepAlive: true }
}

export function SshManager({ entries, save, connect, missing }: {
  entries: SshConnection[]
  save: (entries: SshConnection[]) => Promise<void>
  connect: (id: string) => void
  missing: boolean
}) {
  const [edit, setEdit] = useState(blank)
  const [remove, setRemove] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const exists = entries.some((item) => item.id === edit.id)
  const commit = async (next: SshConnection[]) => {
    setBusy(true)
    try {
      await save(next)
      setEdit(blank())
      setError('')
      setRemove('')
    } catch { setError(tr('写入连接配置失败，请检查设置目录权限')) }
    finally { setBusy(false) }
  }
  return <div className="ssh-editor">
    <p>{tr('使用系统 OpenSSH。可填写 ~/.ssh/config 中的别名，留空的用户名与端口沿用系统配置。认证在终端内完成。')}</p>
    {missing && <p role="alert">{tr('找不到 ssh，请先安装 OpenSSH 客户端。')}</p>}
    {entries.map((c) => <div className="ssh-row" key={c.id}>
      <div><strong>{c.name}</strong><br/>{c.user && c.user + '@'}{c.host}{c.port && tr(' · 端口 {0}', c.port)}</div>
      {remove === c.id ? <>
        <button className="perm-btn" disabled={busy} onClick={() => void commit(entries.filter((e) => e.id !== c.id))}>{tr('确认删除')}</button>
        <button className="perm-btn" onClick={() => setRemove('')}>{tr('取消')}</button>
      </> : <>
        <button className="perm-btn primary" data-ssh-connect disabled={missing || busy} onClick={() => connect(c.id)}>{tr('连接')}</button>
        <button className="perm-btn" data-ssh-edit disabled={busy} onClick={() => { setEdit(c); setRemove(''); setError('') }}>{tr('编辑')}</button>
        <button className="perm-btn" data-ssh-delete disabled={busy} onClick={() => setRemove(c.id)}>{tr('删除')}</button>
      </>}
    </div>)}
    <form onSubmit={(e) => {
      e.preventDefault()
      if (busy) return
      const problem = connectionError(edit)
      if (problem) return setError(problem)
      if (!exists && entries.length >= 100) return setError(tr('最多保存 100 个连接'))
      void commit(exists ? entries.map((c) => c.id === edit.id ? edit : c) : [...entries, edit])
    }}>
      <strong>{exists ? tr('编辑连接') : tr('新建连接')}</strong>
      {([['name', tr('名称'), tr('开发机')], ['host', tr('主机或别名'), 'dev'], ['user', tr('用户名'), tr('可选')], ['port', tr('端口'), tr('可选')]] as const)
        .map(([field, label, hint]) => <label key={field}>{label}
          <input className="settings-select" name={field} autoComplete="off" spellCheck={false} placeholder={hint}
            value={edit[field]} onChange={(e) => setEdit({ ...edit, [field]: e.target.value })}/>
        </label>)}
      <label><input type="checkbox" checked={edit.keepAlive} onChange={(e) => setEdit({ ...edit, keepAlive: e.target.checked })}/>{tr('每 30 秒发送保活请求，最多连续 3 次无响应')}</label>
      {error && <span role="alert">{error}</span>}
      <div><button className="perm-btn primary" disabled={busy} type="submit">{tr('保存')}</button>
        {exists && <button className="perm-btn" type="button" onClick={() => { setEdit(blank()); setError('') }}>{tr('取消编辑')}</button>}</div>
    </form>
  </div>
}
