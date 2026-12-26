import { tr } from './i18n'
import type { Profile } from './types'

export interface SshConnection {
  id: string
  name: string
  host: string
  user: string
  port: string
  keepAlive: boolean
}

// Only store connection metadata. OpenSSH owns identity selection, prompts and host keys.
export function connectionError(item: SshConnection): string {
  if (!/^[\w][\w.-]{0,252}$/.test(item.host) && !/^(?=[\da-f:]*:)[\da-f:.]{2,45}(?:%[\w.-]+)?$/i.test(item.host))
    return tr('请输入主机名、IP 地址或 SSH 别名，不要附加参数')
  if (item.user && !/^[\w][\w.@-]{0,127}$/.test(item.user)) return tr('用户名包含不支持的字符')
  if (item.port && (!/^[1-9]\d{0,4}$/.test(item.port) || Number(item.port) > 65535)) return tr('端口应在 1 到 65535 之间')
  if (!item.name.trim() || item.name.length > 64 || /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(item.name))
    return tr('请输入 1 到 64 个字符的连接名称')
  return ''
}

export function connections(raw: unknown[]): SshConnection[] {
  const ids = new Set<string>()
  return raw.slice(0, 100).flatMap((value) => {
    if (!value || typeof value !== 'object') return []
    const { id, name, host, user, port, keepAlive } = value as SshConnection
    if (![id, name, host, user, port].every((s) => typeof s === 'string' && s.length <= 256) ||
        !/^ssh-[0-9a-f-]{36}$/.test(id) || ids.has(id)) return []
    const entry = { id, name: name.trim(), host, user, port, keepAlive: keepAlive === true }
    if (connectionError(entry)) return []
    ids.add(id)
    return [entry]
  })
}

export function sshProfile(c: SshConnection, available: boolean): Profile {
  const args = c.keepAlive ? ['-o', 'ServerAliveInterval=30', '-o', 'ServerAliveCountMax=3'] : []
  if (c.port) args.push('-p', c.port)
  if (c.user) args.push('-l', c.user)
  return { id: c.id, name: 'SSH · ' + c.name, command: 'ssh', args: [...args, '--', c.host], available }
}
