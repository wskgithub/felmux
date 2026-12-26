import { protocol } from 'electron'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve, sep } from 'node:path'
import { validEntryPath, type PluginRegistry } from './plugins'
import { BRIDGE_BODY } from './tmplugBridge'
import { filesProbe } from './testRunner'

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
function pluginFrameCsp(plugins: PluginRegistry, id: string): string {
  const granted = plugins.effectiveConnect(id)
  return [
    "default-src 'none'",
    "script-src 'self'",
    "worker-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "font-src 'self' data:",
    `connect-src ${granted.length ? granted.join(' ') : "'none'"}`,
    "base-uri 'none'",
    "form-action 'none'"
  ].join('; ')
}

/**
 * 合成宿主页 tmplug://<id>/__tmplug_host__?entry=<相对路径>：沙箱 iframe 的
 * 文档本体。CSP 逐插件合成（见 pluginFrameCsp），帧桥与插件 entry 以同源
 * 资源引用加载（script-src 'self' 即覆盖，无需 unsafe-inline）。entry 经
 * validEntryPath 复核——渲染层只传来字符串，协议侧与 manifest 侧同口径
 */
function servePluginHostPage(plugins: PluginRegistry, u: URL, dir: string, id: string): Response {
  const entry = u.searchParams.get('entry') ?? ''
  if (!entry || !validEntryPath(dir, entry)) {
    return new Response('bad entry', { status: 400 })
  }
  const html =
    '<!doctype html>\n' +
    '<html><head><meta charset="utf-8"><title>plugin:' +
    id +
    '</title>\n' +
    '<meta http-equiv="Content-Security-Policy" content="' +
    pluginFrameCsp(plugins, id) +
    '">\n' +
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
  const js =
    'window.__TMPLUG_META__ = ' +
    JSON.stringify({ id, name: meta.name, version: meta.version }) +
    ';\n' +
    BRIDGE_BODY
  return new Response(js, {
    headers: { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-cache' }
  })
}

/**
 * tmplug:// 处理器。id → 目录的解析以 PluginRegistry 为唯一权威（重复 id 先到
 * 先得，同 id 的影子目录无从越权）；相对路径解码后拒 .. 段，resolve 后必须
 * 仍在插件目录内（双保险）；扩展名白名单外一律 403。渲染层只拿得到 id 与
 * entry 相对路径，绝对路径不出主进程
 */
export function registerTmplugProtocol(plugins: PluginRegistry): void {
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
      if (rel === TMPLUG_HOST_PATH) return servePluginHostPage(plugins, u, dir, u.hostname)
      if (rel === TMPLUG_BRIDGE_PATH) return servePluginBridge(plugins, u.hostname)
      if (!rel || rel.split('/').includes('..')) {
        return new Response('bad path', { status: 400 })
      }
      const abs = resolve(dir, rel)
      if (!abs.startsWith(dir + sep)) return new Response('forbidden', { status: 403 })
      const mime = TMPLUG_MIME[extname(abs).toLowerCase()]
      if (!mime) return new Response('unsupported type', { status: 403 })
      // module 脚本（<script type="module">）一律按 CORS 模式取数：tmplug:// 是
      // 每插件独立 origin，file:// 页面加载即跨源，无 ACAO 头会被浏览器拒掉
      return readFile(abs).then(
        (data) => {
          if (
            __E2E__ &&
            u.hostname === 'files' &&
            rel === 'main.js' &&
            dir === join(__dirname, '..', '..', 'plugins-builtin', 'files')
          ) {
            data = Buffer.concat([data, Buffer.from(filesProbe)])
          }
          return new Response(new Uint8Array(data), {
            headers: {
              'content-type': mime,
              'cache-control': 'no-cache',
              'access-control-allow-origin': '*'
            }
          })
        },
        () => new Response('not found', { status: 404 })
      )
    } catch {
      return new Response('bad request', { status: 400 })
    }
  })
}
