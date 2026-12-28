import { tr } from '../../../shared/i18n'
// 会话去留的三张确认框：关一个正在跑的标签、关整个程序、下次启动要不要恢复后台。
// 都是用户主动走到的决策（或启动时挡在输入之前），Esc 与点遮罩等于「取消 / 暂不恢复」，
// 按键不漏进终端。

import { useEffect, useRef } from 'react'

interface TabProps {
  kind: 'tab'
  pane?: boolean
  title: string
  onPark: () => void
  onKill: () => void
  onCancel: () => void
}

interface QuitProps {
  kind: 'quit'
  onAll: () => void
  onPark: () => void
  onIdle: () => void
  onCancel: () => void
}

interface BootProps {
  kind: 'boot'
  onYes: () => void
  onNo: () => void
}

type Props = TabProps | QuitProps | BootProps

export function SessionPrompt(props: Props): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  const onCancel = props.kind === 'boot' ? props.onNo : props.onCancel
  const onCancelRef = useRef(onCancel)
  onCancelRef.current = onCancel

  useEffect(() => {
    rootRef.current?.focus()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.isComposing || e.keyCode === 229 || e.repeat) return
      e.preventDefault()
      e.stopPropagation()
      onCancelRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const dialog = props.kind === 'tab' ? 'tab' : props.kind === 'quit' ? 'quit' : 'boot'

  return (
    <div
      ref={rootRef}
      className="perm-overlay"
      role="dialog"
      aria-modal="true"
      tabIndex={-1}
      aria-labelledby="session-heading"
      data-dialog={dialog}
      onMouseDown={(e) => {
        // 点遮罩 = 取消。点到卡片上不关，避免拖选文字时松手误关
        if (e.target === e.currentTarget) onCancel()
      }}
    >
      <div className="perm-card session-card">
        {props.kind === 'tab' && (
          <>
            <div className="perm-title" id="session-heading">{props.pane ? tr('关闭当前分屏') : tr('关闭终端')}</div>
            <p className="perm-text">
              {tr('「{0}」里有程序正在运行。可以移到后台继续跑，也可以直接结束。', props.title)}</p>
            <div className="perm-actions">
              <button className="perm-btn" data-choice="cancel" onClick={props.onCancel}>{tr('取消')}</button>
              <button className="perm-btn danger" data-choice="kill" onClick={props.onKill}>
                {props.pane ? tr('仅关闭此分屏') : tr('直接关闭')}
              </button>
              <button className="perm-btn primary" data-choice="park" onClick={props.onPark}>
                {props.pane ? tr('整个标签移到后台') : tr('移到后台')}
              </button>
            </div>
          </>
        )}
        {props.kind === 'quit' && (
          <>
            <div className="perm-title" id="session-heading">{tr('有终端正在运行')}</div>
            <p className="perm-text">{tr('有终端里的程序还在执行。全部关闭会结束当前窗口里的终端；移到后台则让正在运行的继续在后台跑，下次启动再问要不要恢复。已经在后台的终端两种选择都不会动。')}</p>
            <div className="perm-actions session-actions">
              <button className="perm-btn" data-choice="cancel" onClick={props.onCancel}>{tr('取消')}</button>
              <button className="perm-btn" data-choice="idle" onClick={props.onIdle}>{tr('仅关闭未在运行的标签')}</button>
              <button className="perm-btn danger" data-choice="all" onClick={props.onAll}>{tr('全部关闭')}</button>
              <button className="perm-btn primary" data-choice="park" onClick={props.onPark}>{tr('移到后台')}</button>
            </div>
          </>
        )}
        {props.kind === 'boot' && (
          <>
            <div className="perm-title" id="session-heading">{tr('恢复后台终端')}</div>
            <p className="perm-text">{tr('上次退出时，正在运行的终端被移到了后台。要恢复到前台标签页吗？选「暂不恢复」后，它们继续留在后台，可从新建终端菜单里的「后台终端」拉回来。')}</p>
            <div className="perm-actions">
              <button className="perm-btn" data-choice="no" onClick={props.onNo}>{tr('暂不恢复')}</button>
              <button className="perm-btn primary" data-choice="yes" onClick={props.onYes}>{tr('恢复')}</button>
            </div>
          </>
        )}
      </div>
    </div>
  )
}
