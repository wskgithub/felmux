import { tr } from '../../../shared/i18n'
import { useEffect, useState } from 'react'
import { api, type AppSettings } from '../app/api'
import { usePaneStatus } from './TaskStatus'

type Project = Awaited<ReturnType<typeof api.projectInfo>>
interface Props {
  tab: string
  id: string
  settings: AppSettings
  directory: (id: string, cwd: string) => void
  unavailable: string
}

function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  return (
    <>
      {tr('运行中 · ')}
      {Math.max(0, Math.floor((now - start) / 1000))}s
    </>
  )
}

export function TerminalStatus({ tab, id, settings, unavailable, directory }: Props) {
  const status = usePaneStatus(tab, id)
  const [project, setProject] = useState<Project>()
  const { statusDirectory, statusGit, statusTask } = settings
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(false), 1200)
    return () => clearTimeout(timer)
  }, [copied])
  // 快速切换或连续运行命令时合并刷新。隐藏窗口停止查询，只有当前窗格会启动 git。
  useEffect(() => {
    if (unavailable || !id || !(statusDirectory || statusGit)) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    let loading = false
    let lastGit = 0
    let cached: Project | undefined
    const refresh = async () => {
      if (document.hidden || loading || stopped) return
      loading = true
      const cwd =
        cached && Date.now() - lastGit < 30000 ? await api.termCwd(id).catch(() => undefined) : undefined
      let next = cached
      if (!cwd || cwd !== cached?.cwd) {
        next = await api.projectInfo(id, statusGit && !status?.started).catch(() => undefined)
        cached = next
        lastGit = Date.now()
      }
      loading = false
      if (stopped) return
      setProject(next)
      if (next?.cwd) directory(tab, next.cwd)
      timer = setTimeout(refresh, 5000)
    }
    const schedule = () => {
      clearTimeout(timer)
      if (!document.hidden) timer = setTimeout(refresh, 200)
    }
    schedule()
    document.addEventListener('visibilitychange', schedule)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', schedule)
    }
  }, [tab, id, directory, statusDirectory, statusGit, unavailable, status?.started])
  return (
    <div className="terminal-status">
      {unavailable || (
        <>
          {statusDirectory && project?.cwd && (
            <button
              className="status-directory"
              dir="rtl"
              title={tr('{0} · 点击复制路径', project.cwd)}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                api.writeClipboard(project.cwd)
                setCopied(true)
              }}
            >
              <bdi dir="ltr" aria-live="polite">
                {copied ? tr('已复制路径') : project.cwd}
              </bdi>
            </button>
          )}
          {statusGit && project?.branch && (
            <span className="status-git" title={[project.branch, project.root].filter(Boolean).join(' · ')}>
              <svg
                width="12"
                height="12"
                viewBox="0 0 16 16"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                aria-hidden
              >
                <circle cx="4" cy="3" r="2" />
                <circle cx="12" cy="4" r="2" />
                <circle cx="4" cy="13" r="2" />
                <path d="M4 5v6m8-5q0 4-8 4" />
              </svg>{' '}
              {project.branch}
            </span>
          )}
          {statusTask && (
            <span
              className="status-task"
              title={status?.process}
              data-running={!!(status?.started || status?.process) || undefined}
              data-failed={!!status?.code || undefined}
            >
              {status?.started ? (
                <Elapsed start={status.started} />
              ) : status?.process ? (
                '▶ ' + status.process
              ) : status?.code !== undefined ? (
                tr('退出 {0} · {1}s', status.code, status.seconds)
              ) : (
                tr('就绪')
              )}
            </span>
          )}
        </>
      )}
    </div>
  )
}
