import panelCss from './panel.css?raw'
import { protocol } from 'electron'
import { randomBytes } from 'node:crypto'
import { extname, join } from 'node:path'
import type { PluginRegistry } from './plugins'
import { BRIDGE_BODY } from './tmplugBridge'

const TMPLUG_MIME: Record<string, string> = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
}

// Tier 2 合成资源（不走磁盘）：保留路径名以 __ 开头且（宿主页）无扩展名，
// 永远不与插件文件白名单（按扩展名放行 .js/.mjs/…）冲突——插件目录里同名
// 文件被这两个保留名遮蔽，属可接受的行为面
const TMPLUG_HOST_PATH = '__tmplug_host__'
const TMPLUG_BRIDGE_PATH = '__tmplug_bridge__.js'

/** 插件帧的逐插件 CSP：默认零网络，connect-src 仅含已授权 ∩ 已声明 */
function pluginFrameCsp(plugins: PluginRegistry, id: string, styleNonce: string): string {
  const granted = plugins.effectiveConnect(id)
  return [
    "default-src 'none'",
    "script-src 'self'",
    "worker-src 'self'",
    "style-src 'self'" + (styleNonce ? ` 'nonce-${styleNonce}'` : ''),
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src ${granted.length ? granted.join(' ') : "'none'"}`,
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
}

// Only the registered entry may run, with the CSP for its reviewed snapshot.
function servePluginHostPage(plugins: PluginRegistry, u: URL, id: string): Response {
  const entry = u.searchParams.get('entry') ?? ''
  if (!entry || !plugins.acceptsEntry(id, entry)) {
    return new Response('bad entry', { status: 400 })
  }
  // srcdoc 继承父帧 CSP。只允许内置文件面板为静态文档构造带随机 nonce 的样式表。
  const styleNonce = id === 'files' && plugins.isBuiltin(id) ? randomBytes(18).toString('base64') : ''
  const html =
    '<!doctype html>\n' +
    '<html><head><meta charset="utf-8"><title>plugin:' +
    id +
    '</title>\n' +
    '<meta http-equiv="Content-Security-Policy" content="' +
    pluginFrameCsp(plugins, id, styleNonce) +
    '">\n' +
    (styleNonce ? `<style nonce="${styleNonce}"></style>` : '') +
    '</head><body>\n' +
    '<script src="/' +
    TMPLUG_BRIDGE_PATH +
    '"></script>\n' +
    '<script type="module" src="/' +
    entry +
    '"></script>\n' +
    '</body></html>'
  return new Response(html, {
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' }
  })
}

/** 帧桥 tmplug://<id>/__tmplug_bridge__.js：插件元信息内嵌 + 桥实现（见 tmplugBridge.ts）。
 */
function servePluginBridge(plugins: PluginRegistry, id: string): Response {
  const meta = plugins.getMeta(id)
  if (!meta) return new Response('unknown plugin', { status: 404 })
  const js = 'window.__TMPLUG_META__ = ' + JSON.stringify({ id, ...meta }) + ';\n' + BRIDGE_BODY
  return new Response(js, {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }
  })
}

// Text resources come from the exact snapshot used for permission checks.
export function registerTmplugProtocol(plugins: PluginRegistry, filesProbe?: string): void {
  protocol.handle('tmplug', (request) => {
    try {
      const u = new URL(request.url)
      if (!/^[a-z0-9-]{1,64}$/.test(u.hostname)) {
        return new Response('bad plugin id', { status: 400 })
      }
      const dir = plugins.getDir(u.hostname)
      if (!dir) return new Response('unknown plugin', { status: 404 })
      const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '')
      // Tier 2 合成资源优先（保留名，永远到不了磁盘查询）
      if (rel === TMPLUG_HOST_PATH) return servePluginHostPage(plugins, u, u.hostname)
      if (rel === '__tmplug_panel__.css')
        return new Response(panelCss, { headers: { 'content-type': 'text/css' } })
      if (rel === TMPLUG_BRIDGE_PATH) return servePluginBridge(plugins, u.hostname)
      if (!rel || rel.split('/').includes('..')) {
        return new Response('bad path', { status: 400 })
      }
      const mime = TMPLUG_MIME[extname(rel).toLowerCase()]
      if (!mime) return new Response('unsupported type', { status: 403 })
      let data = plugins.resource(u.hostname, rel)
      if (!data) return new Response('not found', { status: 404 })
      if (
        __E2E__ &&
        filesProbe &&
        u.hostname === 'files' &&
        rel === 'main.js' &&
        dir === join(__dirname, '..', '..', 'plugins-builtin', 'files')
      ) {
        data = Buffer.concat([data, Buffer.from(filesProbe)])
      }
      return new Response(new Uint8Array(data), {
        headers: { 'content-type': mime, 'cache-control': 'no-store' }
      })
    } catch {
      return new Response('bad request', { status: 400 })
    }
  })
}
