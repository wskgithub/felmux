// origin 白名单条目：scheme://host[:port]，http 仅放行本机回环（https 任意）
const CONNECT_ORIGIN_RE = /^https?:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/
const MAX_ORIGIN_LEN = 200
// 单插件声明的 origin 条数上限（manifest 侧同值，见 plugins.ts）
export const MAX_PLUGIN_CONNECT = 8

export function validConnectOrigin(s: unknown): s is string {
  if (typeof s !== 'string' || !s || s.length > MAX_ORIGIN_LEN) return false
  if (!CONNECT_ORIGIN_RE.test(s)) return false
  if (s.startsWith('http://')) {
    const host = s.slice('http://'.length).split(':')[0]!
    return host === 'localhost' || host === '127.0.0.1'
  }
  return true
}
