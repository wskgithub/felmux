import { tr } from '../../../shared/i18n'
import { useMemo, useLayoutEffect, useRef, useState } from 'react'
import { api, type AppSettings, type UnparkedTab } from '../app/api'

import { WorkspacePreview, selection } from './WorkspacePreview'
import { activeProject, copyProject, projectRoot, capture, load, portable, readFile, shell, snapshots, store,
  type WindowState, type Workspace, type SavedTab } from './workspaceData'

interface Props extends WindowState {
  initial?: Workspace
  interrupted?: { attached: number; missing: string[] }
  showBackground: () => void
  showClosed: () => void
  apply: (patch: Partial<AppSettings>) => void
  adopt: (items: UnparkedTab[], activeTab: string, activePanes: Record<string, string>, captions: Record<string, string>) => void
  close: () => void
}

export function Workspaces(props: Props) {
  const { apply, adopt, close, interrupted, showBackground, showClosed } = props
  const [automatic] = useState(snapshots)
  const [retries, setRetries] = useState<SavedTab[]>([])
  const [retry, setRetry] = useState<SavedTab>()
  const [info, setInfo] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const [list, setList] = useState(load)
  const [name, setName] = useState('')
  const [command, setCommand] = useState('')
  const [selected, select] = useState<Workspace | undefined>(props.initial)
  const root = useMemo(() => selected && projectRoot(selected), [selected])
  const [target, setTarget] = useState('')
  const [copyName, setCopyName] = useState('')
  const [excluded, exclude] = useState(new Set<string>())
  // 同一次恢复中，先跳过、后重试的标签仍应加入第一次创建的分组。
  const restoredGroups = useRef(new Map<string, string>())
  const partial = useRef(new Map<string, { id: string; panes: string[] }>())
  const toggle = (key: string) => {
    if (busy || !selected || summary || retry) return
    const next = new Set(excluded)
    const tab = selected.tabs.find((item) => item.tab.id === key)
    const keys = tab ? tab.directories.map((_, i) => key + ':' + i) : [key]
    const all = keys.every((k) => next.has(k))
    for (const k of keys) if (all) next.delete(k); else next.add(k)
    exclude(next)
    setInvalid([])
    setError('')
    setRun(false)
  }
  const [run, setRun] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [replacements, setReplacements] = useState(new Map<string, string>())
  const [invalid, setInvalid] = useState<SavedTab[]>([])
  const [summary, setSummary] = useState('')
  const closeButton = useRef<HTMLButtonElement>(null)
  const firstPath = useRef<HTMLInputElement>(null)
  useLayoutEffect(() => {
    // 保存时按钮会被禁用，恢复后按钮可能被移除。保留仍有效的输入焦点，
    // 若浏览器已把焦点移到 body，在下次按键前将它还给对话框。
    // 快速保存可能合并 busy 的两次更新，也要在列表更新后检查焦点。
    const active = document.activeElement
    if (!busy && (summary || error || active === document.body || active?.matches(':disabled'))) {
      (firstPath.current ?? closeButton.current)?.focus()
    }
  }, [busy, summary, error, list])
  const choose = (entry?: Workspace) => {
    exclude(new Set())
    partial.current.clear()
    restoredGroups.current.clear()
    setRetries([])
    setRetry(undefined)
    setInfo('')
    setTarget('')
    setCopyName('')
    select(entry)
    setRun(false)
    setError('')
    setSummary('')
    setInvalid([])
    setReplacements(new Map())
  }
  const persist = (next: Workspace[]) => {
    localStorage.setItem(store, JSON.stringify(next))
    setList(next)
  }
  const action = async (fn: () => Promise<void>) => {
    setBusy(true)
    setError('')
    try { await fn() }
    catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    finally { setBusy(false) }
  }
  const save = async (project = false) => {
    if (!name.trim() || list.some((w) => w.name === name.trim())) throw Error(tr('请输入未被使用的名称'))
    const windowState = await capture(props, name.trim(), project ? '' : command)
    const entry = project ? activeProject(windowState) : windowState
    persist([entry, ...list])
    choose(entry)
    if (project) setInfo(tr('项目已保存，保留 {0} 个标签，跳过 {1} 个。', entry.tabs.length, windowState.tabs.length-entry.tabs.length))
    setName('')
    setCommand('')
  }
  const clone = async () => {
    if (!selected) return
    const name=copyName.trim()
    if (!name || list.some(w=>w.name===name)) throw Error(tr('请输入未被使用的名称'))
    const entry=copyProject(selected,name,target)
    const base=projectRoot(entry)!
    const dirs=[...new Set([base,...entry.tabs.flatMap(t=>t.directories)])]
    const profiles=[...new Set(entry.tabs.flatMap(t=>t.profiles??[t.tab.profileId]))]
    const {paths,unavailable}=await api.checkWorkspace(profiles,dirs,true)
    if (unavailable.length || !paths[0] || paths.some((p,i)=>!p || p!==paths[0]+dirs[i].slice(base.length)))
      throw Error(tr('请核对目标目录、子目录及本地 Shell。'))
    persist([entry,...list])
    choose(entry)
    setInfo(tr('已保存项目副本。核对路径后可恢复。'))
  }
  const importFile = async (file: File) => {
    const entry = await readFile(file)
    if (list.some((w) => w.name === entry.name)) {
      const base = entry.name.slice(0, 80)
      let i = 1
      do { entry.name = base + ' (' + i++ + ')' } while (list.some((w) => w.name === entry.name))
    }
    persist([entry, ...list])
    choose(entry)
    setInfo(tr('已导入本地 Shell 布局，启动命令已移除。请核对目录后再恢复。'))
  }
  const restore = async (w: Workspace, skip = false) => {
    const picked = selection(w.tabs, excluded)
    const candidates = retry ? [retry] : picked.filter((t) => !skip || !invalid.some((bad) => bad.tab.id === t.tab.id))
    if (!candidates.length) throw Error(tr('没有可恢复的标签'))
    const dirs = [...new Set(candidates.flatMap((t) => t.directories))]
    const { paths, unavailable } = await api.checkWorkspace(
      [...new Set(candidates.flatMap((t) => t.profiles ?? [t.tab.profileId]))], dirs.map((d) => replacements.get(d) ?? d), w.localOnly)
    const resolved = new Map(dirs.map((d, i) => [d, paths[i]]))
    const missing = dirs.filter((d) => !resolved.get(d))
    const blocked = candidates.filter((t) =>
      (t.profiles ?? [t.tab.profileId]).some((p) => unavailable.includes(p)) || t.directories.some((d) => !resolved.get(d)))
    if (blocked.length) {
      setInvalid(blocked)
      setReplacements(new Map([...replacements, ...missing.map((d) => [d, replacements.get(d) ?? d] as const)]))
      setRun(false)
      throw Error(tr('未创建标签。{0}{1}', (missing.length ? tr(' 请为无法进入的目录指定替代路径。') : ''), (unavailable.length ? tr(' 不可用的终端配置 {0}', unavailable.join(tr('、'))) : '')))
    }
    setInvalid([])
    const mapped = new Map(w.groups.map((g) => {
      const id = restoredGroups.current.get(g.id) ?? crypto.randomUUID()
      restoredGroups.current.set(g.id, id)
      return [g.id, { ...g, id }]
    }))
    const items: UnparkedTab[] = []
    const errors: string[] = []
    const failed = retry ? retries.filter((t) => t !== retry) : skip ? [...invalid] : []
    const captions: Record<string, string> = {}
    const activePanes: Record<string, string> = {}
    let activeTab = ''
    for (const saved of candidates) {
      const { tab, renamed } = saved
      const directories = saved.directories.map((d) => resolved.get(d)!)
      try {
        let progress = partial.current.get(tab.id)
        if (progress) {
          const current = (await api.paneIndex()).filter((p) => p.tabId === progress!.id)
          if (!current.length) progress = undefined
          else if (current.length !== progress.panes.length || progress.panes.some((id, i) =>
            !current.some((p) => p.id === id && !p.parked && p.cwd === directories[i]))) {
            throw Error(tr('部分恢复的窗格已变化，请先核对或关闭后重试'))
          }
        }
        if (!progress) {
          const created = await api.createTerm(saved.profiles?.[0] ?? tab.profileId, directories[0])
          const group = tab.groupId ? mapped.get(tab.groupId) : undefined
          const title = renamed || directories[0] === saved.directories[0] ? tab.title : created.title
          items.push({ tab: { ...created, groupId: group?.id, pinned: tab.pinned, title }, renamed, group })
          progress = { id: created.id, panes: [created.id] }
          partial.current.set(tab.id, progress)
        }
        const { id, panes: paneIds } = progress
        if (w.active === tab.id || retry) activeTab = id
        for (const dir of directories.slice(paneIds.length)) {
          paneIds.push(await api.splitPane(id, paneIds.at(-1)!, 'h', dir, saved.profiles?.[paneIds.length] ?? tab.profileId))
        }
        paneIds.forEach((id, i) => { if (saved.captions?.[i]) {
          captions[id] = saved.captions[i]
          api.namePane(id, captions[id])
        } })
        if (paneIds.length > 1 && saved.layout) await api.restoreLayout(id, saved.layout)
        activePanes[id] = paneIds[saved.active] ?? id
        const actual = await Promise.all(paneIds.map((id) => api.termCwd(id)))
        const mismatch = actual.findIndex((dir, i) => dir !== directories[i])
        if (mismatch >= 0) {
          const item = items.find((item) => item.tab.id === id)
          if (item) item.tab.title = tr('请核对目录 · {0}', item.tab.title)
          throw Error(tr('分屏 {0} 预期目录 {1}，实际目录 {2}', mismatch + 1, directories[mismatch], actual[mismatch] || tr('未知')))
        }
        partial.current.delete(tab.id)
      } catch (e) { failed.push(saved); errors.push(tab.title + ' · ' + String(e)) }
    }
    // 部分恢复失败也要接管已创建的终端，不留下无入口的进程。
    if (items.length || Object.keys(activePanes).length) {
      api.restoreSize(w.width, w.height)
      apply({ fontFamily: w.fontFamily, fontSize: w.fontSize })
      for (const pane of Object.values(activePanes)) api.selectPane(pane)
      adopt(items, activeTab, activePanes, captions)
    }
    if (errors.length || skip || retry) {
      setRun(false)
      setRetry(undefined)
      setRetries(failed)
      setSummary(tr('完整恢复 {0} 个标签，跳过 {1} 个，失败或部分恢复 {2} 个。未执行启动命令。', candidates.length - errors.length, skip ? picked.length - candidates.length : 0, errors.length))
      setError(errors.join('，'))
      return
    }
    if (!excluded.size && run && w.command && shell(items[0].tab.profileId) && !/[\x00-\x1f\x7f]/.test(w.command)) {
      if (await api.termCwd(items[0].tab.id) !== w.tabs[0].directories[0]) throw Error(tr('目录已变化，未执行启动命令'))
      api.write(items[0].tab.id, w.command + '\r')
    }
    close()
  }
  return <div className="perm-overlay utility-overlay" role="dialog" aria-modal="true"
    onMouseDown={(e) => { if (!busy && e.target === e.currentTarget) close() }}
    onKeyDown={(e) => { if (!busy && e.key === 'Escape') close() }}>
    <div className="perm-card utility-card">
      <div className="perm-title">{tr('工作区与恢复中心')}</div>
      {interrupted && <p>{tr('上次会话中断，已重新连接 ')}{interrupted.attached}{tr(' 个前台标签。')}{interrupted.missing.length > 0 && tr('未找到原进程的标签有 {0}', interrupted.missing.join(tr('、')))}</p>}
      <form onSubmit={(e) => { e.preventDefault(); void action(save) }}>
        <div className="utility-row">
          <input autoFocus aria-label={tr('工作区名称')} placeholder={tr('工作区名称')} value={name} maxLength={60}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && !busy) {
                e.preventDefault()
                void action(save)
              }
            }}
            onChange={(e) => setName(e.target.value)} />
          <button className="perm-btn primary" disabled={busy || !name.trim()}>{tr('保存当前窗口')}</button>
          <button type="button" className="perm-btn" disabled={busy || !name.trim()} data-project-save
            title={tr('仅保留所有窗格都在活动目录内的本地标签，忽略启动命令。')}
            onClick={()=>void action(()=>save(true))}>{tr('仅保存当前项目')}</button>
        </div>
        <input aria-label={tr('启动命令')} placeholder={tr('可选启动命令 · 首个本地 Shell · 明文保存，请勿填写密钥')}
          maxLength={500} value={command} onChange={(e) => setCommand(e.target.value)} />
      </form>
      <div className="utility-row recovery-actions">
        <button className="perm-btn" disabled={busy} onClick={showBackground}>{tr('连接后台进程')}</button>
        <button className="perm-btn" disabled={busy} onClick={showClosed}>{tr('最近关闭的目录')}</button>
        <input hidden ref={file} type="file" accept=".json" onChange={(e) => {
          const f = e.currentTarget.files?.[0]
          e.currentTarget.value = ''
          if (f) void action(() => importFile(f))
        }} />
        <button className="perm-btn" disabled={busy} onClick={() => file.current?.click()}>{tr('导入 JSON')}</button>
        {selected && <button className="perm-btn" disabled={busy} data-export
          title={tr('仅导出本地 Shell 布局和路径，不含启动命令')}
          onClick={() => void action(async () => {
            if (await api.exportWorkspace(portable(selected))) setInfo(tr('已导出布局和路径，未包含启动命令。'))
          })}>{tr('导出布局')}</button>}
      </div>
      <p>{tr('以下布局将新建终端并应用字体和窗口大小。后台进程可在上方直接连接。')}</p>
      {info && <p>{info}</p>}
      <div className="utility-results">{list.map((w) =>
        <button key={w.name} disabled={busy} className={selected === w ? 'current' : ''}
          onClick={() => choose(w)}>
          <span>{w.name}</span><code>{w.tabs.length}{tr(' 标签 · ')}{w.tabs.reduce((n, t) => n + t.directories.length, 0)}{tr(' 窗格')}</code>
        </button>)}</div>
      {automatic.length > 0 && <div className="utility-results snapshots">
        {automatic.map((entry, i) => <button key={i} disabled={busy} className={selected === entry ? 'current' : ''}
          onClick={() => choose(entry)}>
          <span>{entry.name}</span><code>{entry.tabs.length}{tr(' 标签 · 自动快照')}</code>
        </button>)}
      </div>}
      {selected && <>
        {root && !retry && !invalid.length && !summary && !excluded.size &&
          <details className="project-copy" key={selected.name}>
            <summary>{tr('复制到其他项目')}</summary>
            <p>{tr('将 {0} 替换为新项目目录。保留相对子目录与分屏，不复制文件和启动命令。',root)}</p>
            <div className="utility-row">
              <input data-project-name maxLength={60} disabled={busy} value={copyName} placeholder={tr('新模板名称')} aria-label={tr('新模板名称')} onChange={e=>setCopyName(e.target.value)}/>
              <input data-project-root maxLength={4096} disabled={busy} value={target} placeholder={tr('新项目目录')} aria-label={tr('新项目目录')} onChange={e=>setTarget(e.target.value)}/>
              <button data-project-copy className="perm-btn" disabled={busy||!target||!copyName.trim()} onClick={()=>void action(clone)}>{tr('复制项目模板')}</button>
            </div>
          </details>}
        <WorkspacePreview tabs={retry ? [retry] : selected.tabs} excluded={excluded} toggle={toggle} />
        {excluded.size > 0 && <p>{tr('仅恢复勾选的窗格，部分布局将平铺。不会执行启动命令。')}</p>}
        {selected.command && !retry && <label><input type="checkbox" disabled={busy || !!excluded.size || !!invalid.length || !!summary} checked={run} onChange={(e) => setRun(e.target.checked)} />{tr('本次执行 ')}<code>{selected.command}</code></label>}
      </>}
      {error && <p role="alert">{error}</p>}
      {invalid.length > 0 && <div className="workspace-repair">
        <p>{tr('受影响的标签　')}{invalid.map((s) => s.tab.title).join(tr('、'))}</p>
        {[...replacements].map(([dir, value], i) => <label key={dir}>
          {dir || tr('空目录')}{tr(' → 本次替代路径')}<input ref={!i ? firstPath : undefined} aria-label={tr('替代目录')} placeholder={tr('绝对路径')} value={value} disabled={busy}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing && selected && !busy) void action(() => restore(selected))
            }}
            onChange={(e) => setReplacements(new Map(replacements).set(dir, e.target.value))} />
        </label>)}
        <small>{tr('仅本次生效，原模板保持不变。此次不执行启动命令。')}</small>
      </div>}
      {summary && <p role="status">{summary}</p>}
      {!!retries.length && summary && <>
        <p>{tr('重试会复用仍在原目录的已创建窗格，补齐缺失项。')}</p>
        <div className="utility-results">{retries.map((entry) =>
          <button key={entry.tab.id} data-retry disabled={busy} onClick={() => {
            setRetry(entry)
            setRun(false)
            setSummary('')
            setError('')
            setReplacements(new Map())
          }}>{tr('单独重试 · ')}{entry.tab.title}</button>)}</div>
      </>}
      {retry && <p>{tr('仅重试 ')}{retry.tab.title} · {retry.directories.join(' · ')}</p>}
      <div className="perm-actions">
        <button ref={closeButton} className="perm-btn" disabled={busy} onClick={close}>{tr('关闭')}</button>
        {selected && !summary && <>
          {!retry && !invalid.length && list.includes(selected) && <button className="perm-btn danger" disabled={busy} onClick={() => void action(async () => {
            persist(list.filter((w) => w !== selected))
            choose()
          })}>{tr('删除模板')}</button>}
          {!retry && invalid.length > 0 && invalid.length < selection(selected.tabs, excluded).length &&
            <button className="perm-btn" data-skip disabled={busy}
              onClick={() => void action(() => restore(selected, true))}>{tr('跳过 ')}{invalid.length}{tr(' 个标签')}</button>}
          <button className="perm-btn primary" data-restore disabled={busy}
            onClick={() => void action(() => restore(selected))}>{busy ? tr('恢复中…') : retry ? tr('重试此标签') : tr('恢复工作区')}</button>
        </>}
      </div>
    </div>
  </div>
}
