import { runWorkbench } from './workbenchTests'
import {
  runCliSequence,
  runProductivity,
  runEfficiency,
  runRecovery,
  runProtocol,
  runResilience,
  runWorkflow
} from './interactionTests'
import { app, BrowserWindow } from 'electron'
import { randomUUID } from 'crypto'
import { mkdirSync, mkdtempSync } from 'fs'
import { join, resolve } from 'path'
import { tmpdir } from 'os'
import { runE2ESequence } from './suites/tabs'
import {
  runInputSequence,
  runStartupSequence,
  runScrollSequence,
  runImeSequence,
  runDropSequence,
  runSearchSequence
} from './suites/input'
import { runSplitsSequence, runZoomSequence } from './suites/splits'
import { runLinksSequence } from './suites/links'
import { runSidebarSequence, runPaletteSequence } from './suites/navigation'
import { runProfileRefreshSequence, runThemesSequence, runAgentsSequence } from './suites/profiles'
import { seedLoad, runPluginLoad } from './suites/pluginLoad'
import { runEcosystem } from './suites/ecosystem'
import { runPluginsSequence, runCodePluginsSequence } from './suites/plugins'
import { runFilesSequence } from './suites/files'
import { runLanguage } from './suites/language'
import { runMaintenance } from './suites/maintenance'
import { runBrand } from './suites/brand'
import { runWebglSequence } from './suites/webgl'
import {
  runSessionPhase1,
  runSessionPhase2,
  runKeepSeedSequence,
  runKeepOpenSequence,
  runKeepPruneSequence,
  runParkSequence
} from './suites/sessions'
import type { TestContext, SuiteContext } from './suites/context'
import { prepareFixtures } from './suites/fixtures'
import { argvHas, argvFlag, delay, waitUntil, snapshotMetrics, typeChars, pressKey } from './suites/helpers'

// 唯一的测试入口。套件一旦被识别，就在读取任何应用配置之前隔离环境。
export function prepareTests(ctx: TestContext) {
  const { backend, hub, registry } = ctx
  const suites: Record<string, (win: BrowserWindow, ctx: SuiteContext) => Promise<void>> = {
    workbench: runWorkbench,
    startup: runStartupSequence,
    input: runInputSequence,
    cli: runCliSequence,
    workflow: runWorkflow,
    resilience: runResilience,
    protocol: runProtocol,
    productivity: runProductivity,
    recovery: runRecovery,
    efficiency: runEfficiency,
    sidebar: runSidebarSequence,
    search: runSearchSequence,
    splits: runSplitsSequence,
    zoom: runZoomSequence,
    links: runLinksSequence,
    palette: runPaletteSequence,
    'profile-refresh': runProfileRefreshSequence,
    themes: runThemesSequence,
    maintenance: runMaintenance,
    brand: runBrand,
    language: runLanguage,
    ecosystem: runEcosystem,
    'plugin-load': runPluginLoad,
    plugins: runPluginsSequence,
    'code-plugins': runCodePluginsSequence,
    agents: runAgentsSequence,
    ime: runImeSequence,
    drop: runDropSequence,
    files: runFilesSequence,
    scroll: runScrollSequence,
    webgl: runWebglSequence,
    'webgl-fallback': runWebglSequence,
    session: (win, context) =>
      phase === 'phase1' ? runSessionPhase1(win, context) : runSessionPhase2(win, context),
    keep: (win, context) =>
      phase === 'seed'
        ? runKeepSeedSequence(win, context)
        : phase === 'open'
          ? runKeepOpenSequence(win, context)
          : runKeepPruneSequence(win, context),
    park: (win, context) => runParkSequence(win, context, phase),
    tabs: (win, context) => runE2ESequence(win, context, Math.max(1, Number(phase) || 20))
  }
  const smoke = argvHas('--smoke')
  const suite = smoke
    ? 'smoke'
    : Object.keys(suites).find((k) => argvHas('--e2e-' + k) || argvFlag('--e2e-' + k) !== undefined)
  if (!suite) return null
  const phase = argvFlag('--e2e-' + suite) ?? ''
  const phases: Record<string, string[]> = {
    maintenance: ['seed', 'safe', 'normal', 'broken'],
    session: ['phase1', 'phase2'],
    keep: ['seed', 'open', 'prune'],
    park: ['ui', 'seed', 'front', 'no', 'yes', 'again', 'stay']
  }
  const multi = !!phases[suite]
  const dir = argvFlag('--e2e-user-data')
  if (multi && (!dir || !phases[suite].includes(phase))) {
    console.error('E2E_FAIL: 会话回归需要有效阶段及 --e2e-user-data=<临时目录>')
    process.exit(1)
  }
  // 多阶段只与同一测试目录下的上次运行共享 socket。绝不清理传入目录。
  const root = multi ? resolve(dir!, '.tm-test') : mkdtempSync(join(tmpdir(), 'tm-'))
  const home = join(root, 'home')
  const config = join(root, 'config')
  const userData = join(root, 'data')
  for (const path of [home, config, userData]) mkdirSync(path, { recursive: true })
  Object.assign(process.env, {
    HOME: home,
    XDG_CONFIG_HOME: config,
    XDG_DATA_HOME: join(root, 'share'),
    XDG_CACHE_HOME: join(root, 'cache'),
    TMUX_TMPDIR: root,
    SHELL: '/bin/bash'
  })
  delete process.env.TMUX
  delete process.env.TMUX_PANE
  app.setPath('home', home)
  app.setPath('userData', userData)
  if (suite === 'webgl-fallback') {
    app.commandLine.appendSwitch('disable-webgl')
    app.commandLine.appendSwitch('disable-gpu')
    app.commandLine.appendSwitch('disable-software-rasterizer')
  }

  /** 无窗口冒烟：真实 shell 回显往返，验证 输入→tmux→shell→输出 全链路 */
  async function runSmoke(): Promise<void> {
    try {
      const profile = registry.list()[0]
      const info = await backend.create(profile)
      const marker = `SMOKE_${randomUUID().slice(0, 8)}`
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('smoke timeout')), 15000)
        const onData = (_id: string, d: string) => {
          if (d.includes(marker)) {
            clearTimeout(timer)
            hub.off('term:data', onData)
            resolve()
          }
        }
        hub.on('term:data', onData)
        backend.write(info.id, `echo ${marker}\r`)
      })
      // 原始 PTY 下逐字节比对，覆盖 2 KB 分包与旧 8 KB 分界处的 UTF-8 字符。
      const payload = 'a'.repeat(2047) + '😀' + 'b'.repeat(6140) + '😀汉字$HOME\r\n\n\r\x00'
      const bytes = Buffer.byteLength(payload)
      let output = ''
      const collect = (_id: string, data: string) => {
        output += data
      }
      hub.on('term:data', collect)
      const sink = await backend.create({
        id: 'raw',
        name: 'raw',
        command: '/bin/bash',
        args: ['-c', `stty raw -echo; echo READY; head -c ${bytes} | base64 -w0; echo DONE; sleep 5`]
      })
      if (!(await waitUntil(() => output.includes('READY'), 5000, 50))) throw new Error('raw PTY not ready')
      output = ''
      backend.write(sink.id, payload)
      const expected = Buffer.from(payload).toString('base64')
      if (!(await waitUntil(() => output.includes(expected + 'DONE'), 5000, 50))) {
        throw new Error('long input mismatch')
      }
      hub.off('term:data', collect)
      const m = snapshotMetrics()
      console.log('SMOKE_OK ' + JSON.stringify({ metrics: m }))
      await backend.dispose()
      app.exit(0)
    } catch (err) {
      console.error('SMOKE_FAIL:', err)
      await backend.dispose().catch(() => undefined)
      app.exit(1)
    }
  }

  const fixtures = prepareFixtures(root, suite)
  if (
    (suite === 'maintenance' && phase === 'safe') ||
    suite === 'plugin-load' ||
    (suite === 'tabs' && process.env.TM_STRESS_PLUGINS === '1')
  ) {
    seedLoad(userData)
  }
  const context = { ...ctx, fixtures, root, waitUntil, typeChars, pressKey, delay, argvHas }
  return {
    systemLanguage: suite === 'language' ? ('en' as const) : ('zh-CN' as const),
    multi,
    attach: multi && ['phase2', 'open', 'yes', 'no', 'again', 'stay'].includes(phase),
    testClose: suite === 'park' && phase === 'ui',
    openDir:
      suite === 'files' ? fixtures.FILES_E2E_FIXTURE : suite === 'agents' ? fixtures.AGENTS_UD : undefined,
    agent: suite === 'agents' ? 'c-fake' : undefined,
    smoke: smoke ? runSmoke : null,
    onWindow(win: BrowserWindow, started: Promise<unknown>) {
      win.webContents.once('did-finish-load', () => {
        void delay(800)
          .then(async () => {
            await started
            await suites[suite](win, context)
          })
          .catch(async (e) => {
            console.error('E2E_FAIL:', e)
            await backend.dispose().catch(() => undefined)
            app.exit(1)
          })
      })
    }
  }
}

// 仅开发构建向内置文件面板追加快照探针。
export const filesProbe = `\n;window.__e2ePlugin = () => ({
    cwd: S.cwd,
    sel: S.filtered[S.sel] ? S.filtered[S.sel].name : null,
    selKind: S.filtered[S.sel] ? S.filtered[S.sel].kind : null,
    count: S.filtered.length,
    total: S.entries.length,
    filter: S.filter,
    mode: S.mode,
    follow: S.follow,
    confirm: S.confirmTrash,
    preview: preview.kind,
    msg: S.msg,
    // 批量选择 / 剪贴板 / 排序 / 历史 / 查找视图
    selN: S.selected.size,
    visual: S.visual != null,
    clip: S.clip ? S.clip.mode + ':' + S.clip.paths.length : null,
    sort: S.sort.by + (S.sort.dirsFirst ? '+d' : ''),
    histN: S.hist.length,
    histAt: S.histAt,
    view: S.findResults ? 'find' : 'dir',
    findQ: S.findResults ? S.findResults.q : null,
    names: S.filtered.slice(0, 10).map((e) => e.name),
    // 布局几何：前三个渲染行的视口 top（严格递增才算行真正铺开）、空态遮罩
    // 可见性、预览折叠态——纯视觉缺陷状态快照照不见，用几何量守
    rowTops: [...document.querySelectorAll('#list .row')]
      .slice(0, 3)
      .map((r) => Math.round(r.getBoundingClientRect().top)),
    emptyShown: !elEmpty.hidden,
    pvFold: preview.folded
  })`
