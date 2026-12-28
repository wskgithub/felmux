import { app } from 'electron'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import type { Profile } from '../settings/profiles'

// 仅处理不带脚本参数的交互式配置。启动文件保留在应用目录，绝不写入用户 rc。
const zshEnv = [
  'typeset -g _tm_boot_dir=$ZDOTDIR',
  'if [[ -n $TM_USER_ZDOTDIR ]]; then export ZDOTDIR=$TM_USER_ZDOTDIR; else unset ZDOTDIR; fi',
  'unset TM_USER_ZDOTDIR',
  '[[ -r "${ZDOTDIR:-$HOME}/.zshenv" ]] && source "${ZDOTDIR:-$HOME}/.zshenv"',
  'typeset -g _tm_rc_dir=$ZDOTDIR',
  'export ZDOTDIR=$_tm_boot_dir',
  'unset _tm_boot_dir'
].join('\n')

const zshRc = [
  'if [[ -n $_tm_rc_dir ]]; then export ZDOTDIR=$_tm_rc_dir; else unset ZDOTDIR; fi',
  'unset _tm_rc_dir',
  '[[ -r "${ZDOTDIR:-$HOME}/.zshrc" ]] && source "${ZDOTDIR:-$HOME}/.zshrc"',
  'autoload -Uz add-zsh-hook',
  '_tm_preexec() { printf "\\033]133;C\\007" }',
  '_tm_precmd() {',
  '  local rc=$?',
  '  printf "\\033]133;D;%d\\007" "$rc"',
  '  case "$PWD" in *[[:cntrl:]]*) printf "\\033]133;A\\007" ;; *) printf "\\033]133;A;tm-cwd=%s\\007" "$PWD" ;; esac',
  "  local marker=$'%{\\e]133;B\\a%}'",
  '  [[ "$PROMPT" == *"$marker" ]] || PROMPT+="$marker"',
  '}',
  'add-zsh-hook preexec _tm_preexec',
  'add-zsh-hook precmd _tm_precmd'
].join('\n')

const fishInit = [
  'function _tm_start --on-event fish_preexec; printf "\\e]133;C\\a"; end',
  'function _tm_end --on-event fish_postexec; printf "\\e]133;D;%d\\a" $status; end',
  'functions -c fish_prompt _tm_user_prompt',
  'function fish_prompt',
  '  set -l tm_code $status',
  '  if string match -qr "[[:cntrl:]]" -- "$PWD"; printf "\\e]133;A\\a"; else; printf "\\e]133;A;tm-cwd=%s\\a" "$PWD"; end',
  '  function _tm_exit; return $argv[1]; end',
  '  _tm_exit $tm_code',
  '  _tm_user_prompt',
  '  printf "\\e]133;B\\a"',
  'end'
].join('\n')

export function interactiveProfile(profile: Profile): Profile {
  if (profile.args?.length || !profile.command) return profile
  switch (basename(profile.command)) {
    case 'fish': return { ...profile, args: ['-C', fishInit] }
    case 'zsh': {
      const dir = join(app.getPath('userData'), 'shell-integration', 'zsh')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileSync(join(dir, '.zshenv'), zshEnv, { mode: 0o600 })
      writeFileSync(join(dir, '.zshrc'), zshRc, { mode: 0o600 })
      const original = profile.env?.ZDOTDIR ?? process.env.ZDOTDIR ?? ''
      return { ...profile, env: { ...profile.env, ZDOTDIR: dir, TM_USER_ZDOTDIR: original === dir ? '' : original } }
    }
    default: return profile
  }
}
