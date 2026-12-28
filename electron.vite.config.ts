import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { bundleDirectory, parsePackage } from './src/main/plugins/pluginPackages'
import { execFileSync } from 'node:child_process'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import catalog from './catalog/catalog.json'
import { version } from './package.json'

// 生产打包剔除 smoke/e2e 编排（安全加固：测试钩子不进分发物）。
// dist/dist:dir 置 TERM_MGR_E2E=0 → __E2E__=false；默认构建（smoke/e2e 回归用）
// 保留。常量声明见 src/shared/globals.d.ts。
const keepE2E = process.env.TERM_MGR_E2E !== '0'

// ── CSP 构建期收紧 ──
// 与 src/renderer/index.html 里的基础版同源：构建时把 meta 内容替换为严格版
//（default-src 收 'none'、显式 connect-src 'none'、object/base/form 全禁）。
// 严格版把「应用本体零网络」从约定升级为技术强制——fetch/XHR/WebSocket/
// sendBeacon 全拒；代码级插件跑在 tmplug:// 沙箱 iframe 里（Tier 2），有
// 自己的逐插件 CSP，这里只负责放行 frame-src。dev 不替换：vite HMR 的
// ws 连接依赖 default-src 'self'。替换用 split/join 全量替换（replace 只换首个）
const CSP_BASE =
  "default-src 'self'; script-src 'self' tmplug:; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' tmplug: data:; font-src 'self' tmplug: data:; frame-src tmplug:"
const CSP_STRICT =
  "default-src 'none'; script-src 'self' tmplug:; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' tmplug: data:; font-src 'self' tmplug: data:; frame-src tmplug:; connect-src 'none'; " +
  "object-src 'none'; base-uri 'none'; form-action 'none'"

function strictCsp(): Plugin {
  let building = false
  return {
    name: 'tm-strict-csp',
    config(_cfg, env) {
      building = env.command === 'build'
    },
    transformIndexHtml(html) {
      if (!building) return html
      return html.split(CSP_BASE).join(CSP_STRICT)
    }
  }
}

function buildInfo() {
  let revision = 'unknown'
  try {
    const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()
    revision = git('rev-parse', '--short', 'HEAD') + (git('status', '--porcelain') ? '-dirty' : '')
  } catch {
    /* 源码压缩包不含 .git */
  }
  return { revision, utc: new Date().toISOString() }
}

// 两个进程使用同一次构建的版本信息。打开设置不需要启动 tmux 或查询窗格。
const defines = {
  __E2E__: JSON.stringify(keepE2E),
  __BUILD_INFO__: JSON.stringify(buildInfo()),
  __APP_VERSION__: JSON.stringify(version)
}

// Validate the exact official snapshots once per build. The runtime still
// checks the actual bytes and manifests, including any local changes.
const checkedPlugins = readdirSync('plugins-builtin', { withFileTypes: true })
  .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
  .map((entry) => parsePackage(bundleDirectory(join('plugins-builtin', entry.name))).digest)

// 只嵌入清单列出的分发包，拒绝重复条目与摘要不符的文件。
const sampleIds = new Set<string>()
const samples = catalog.map(({ id, license, sha256 }) => {
  if (!/^[a-z][a-z0-9-]{0,63}$/.test(id) || sampleIds.has(id)) throw Error('Invalid catalog ID ' + id)
  sampleIds.add(id)
  const raw = readFileSync(join('catalog', id + '.tmplugin'), 'utf8')
  const pkg = parsePackage(raw)
  if (pkg.id !== id || pkg.digest !== sha256) throw Error('Catalog mismatch for ' + id)
  return { id, raw, license, sha256 }
})

export default defineConfig({
  main: {
    define: { ...defines, __PLUGIN_CATALOG__: JSON.stringify(samples), __BUILTIN_PLUGIN_DIGESTS__: JSON.stringify(checkedPlugins) },
    // 默认配置下 rollup 不会摇掉 __E2E__=false 分支里失去引用的函数声明，
    // 'smallest' 把它们连同死分支一起剔除（入口模块顶层语句始终保留，安全）
    build: { minify: keepE2E ? false : 'esbuild', rollupOptions: { treeshake: 'smallest' } }
  },
  preload: {},
  renderer: {
    define: defines,
    build: { minify: 'esbuild' },
    plugins: [react(), strictCsp()]
  }
})
