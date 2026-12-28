import { basename } from 'node:path'
import { readFileSync } from 'node:fs'
import type { Profile } from '../../shared/types'
import { interactiveProfile } from './shellMarkers'
// 只用于命令参数，避免 tmux 在分词时展开变量或把换行当作下一条命令。
export function tmuxToken(s: string): string {
  return (
    '"' +
    s
      .replace(/[\\$"]/g, '\\$&')
      .replace(/\n/g, '\\n')
      .replace(/\r/g, '\\r') +
    '"'
  )
}

// pane 内 /bin/sh -c 执行的单词引用
function shQuote(s: string): string {
  return "'" + s.replace(/'/g, `'\\''`) + "'"
}

// 「空闲 shell」的 pane_current_command 取值集：tmux 报告 pane 前台进程名，
// shell 本体在提示符待命时就是这些名字（login/参数形态不出现，comm 名恒裸）。
// 不在此集内 = 前台有别的程序在跑（vim/ssh/sleep/python REPL…）= 在保
export const IDLE_SHELL_CMDS = new Set([
  'sh',
  'bash',
  'zsh',
  'fish',
  'dash',
  'ksh',
  'mksh',
  'csh',
  'tcsh',
  'yash',
  'elvish',
  'xonsh',
  'oil',
  'osh',
  'nu',
  'nushell',
  'pwsh',
  'powershell'
])

/** shell 是否还挂着活子进程（后台任务/挂起的作业）：pane_current_command 只看
    前台，`sleep 300 &` 时的报值仍是 shell 本体——用 /proc 的 children 判定。
    读不到（进程已死/文件缺失）视为无子进程；目标是 Linux，/proc 恒在 */
export function shellHasLiveChildren(pid: string): boolean {
  try {
    const kids = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim()
    if (!kids) return false
    return kids.split(/\s+/).some((k) => {
      try {
        process.kill(Number(k), 0)
        return true
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

/** profile 命令/环境的 tmux 参数拼装（new-window 与 split-window 共用）。
      关键：shell-command 只取余下的【第一个】tmux token——argv 必须先各自
      shQuote 保住 shell 层词边界、join 成一条命令串，再整段经 tmuxToken 作为
      【一个】tmux 参数传入（spike 实测 tmux 双引号串原样交给 sh -c） */
export function profileArgs(
  profile: Profile,
  { shellIntegration, commandHistory }: { shellIntegration: boolean; commandHistory: boolean },
  isPluginProfile: (profile: Profile) => boolean
) {
  // tmux 3.2a 偶尔只发 %window-close，来不及把短命令最后的 %output 送到控制端。
  // 仅插件的非交互命令在结束后短暂保留 PTY。实参按位置传递，保留命令退出码。
  const drain =
    profile.command &&
    isPluginProfile(profile) &&
    (!IDLE_SHELL_CMDS.has(basename(profile.command)) || profile.args?.includes('-c'))
  if (shellIntegration || commandHistory) profile = interactiveProfile(profile)
  const argv = profile.command ? [profile.command, ...(profile.args ?? [])] : []
  if (drain) argv.unshift('/bin/sh', '-c', '"$@"; rc=$?; /bin/sleep 0.05; exit "$rc"', 'term-manager')
  const cmdline = argv.map(shQuote).join(' ')
  // 仅为用户明确启用的 Bash 会话提供默认标记，profile.env 与 rc 文件仍可覆盖。
  const markers: Record<string, string> = {}
  if ((shellIntegration || commandHistory) && basename(profile.command || '') === 'bash') {
    if (!process.env.PS0) markers.PS0 = '\\[\\e]133;C\\a\\]'
    if (!process.env.PROMPT_COMMAND) {
      markers.PROMPT_COMMAND = `printf '\\033]133;D;%d\\007' "$?"`
      if (commandHistory) {
        // 直接在提示符记录目录，防止 tmux 异步查询拿到下一次 cd 的结果。
        // 路径始终作为 %s 参数，包含控制字符则放弃，避免终止 OSC。
        markers.PROMPT_COMMAND += `; case "$PWD" in *[[:cntrl:]]*) printf '\\033]133;A\\007' ;; *) printf '\\033]133;A;tm-cwd=%s\\007' "$PWD" ;; esac`
        // B 标记提示符的结束。只追加一次零宽控制序列，保留用户的提示符和换行。
        const end = '\\[\\e]133;B\\a\\]'
        markers.PROMPT_COMMAND += `; case "$PS1" in *'${end}') ;; *) PS1+='${end}' ;; esac`
      } else markers.PROMPT_COMMAND += `; printf '\\033]133;A\\007'`
    }
  }
  const envArgs = Object.entries({ ...markers, COLORTERM: 'truecolor', ...profile.env })
    .map(([k, v]) => `-e ${tmuxToken(`${k}=${v}`)}`)
    .join(' ')
  return { envArgs, cmdToken: cmdline ? tmuxToken(cmdline) : '' }
}
