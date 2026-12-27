import { pssMiB, verifyLoad } from './pluginLoad'
import { runSoak } from '../soakTest'
import { app, BrowserWindow } from 'electron'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { randomUUID } from 'crypto'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { SuiteContext } from './context'
import {
  terminalRenderer,
  hardwareMatches,
  delay,
  snapshotMetrics,
  argvFlag,
  waitUntil,
  argvHas
} from './helpers'

interface E2EState {
  created: number
  latencies: number[]
  tabReady: number[]
  errors: string[]
  done: boolean
  activeId: string
}

async function pollE2EState(win: BrowserWindow): Promise<E2EState> {
  const raw = (await win.webContents.executeJavaScript('JSON.stringify(window.__e2e)')) as string
  return JSON.parse(raw) as E2EState
}

/** 端到端测试编排：批量开标签 → 截图 → xdotool 真实键盘注入 → 汇总性能 */
export async function runE2ESequence(win: BrowserWindow, ctx: SuiteContext, n: number): Promise<void> {
  const { backend, hub } = ctx
  const outDir = argvFlag('--e2e-out') ?? join(app.getPath('userData'), 'e2e')
  mkdirSync(outDir, { recursive: true })
  const snap = async (name: string) => {
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `${name}.png`), img.toPNG())
    console.log(`E2E_SNAP ${name}`)
  }

  await delay(2000)
  await snap('01-boot')

  // 统计驱动阶段后端实际产出的事件数（区分"后端没输出"vs"渲染层收不到"）
  let backendEvents = 0
  let markersAtMain = 0
  const countTap = (id: string, d: string) => {
    backendEvents++
    if (d.includes('BM')) markersAtMain++
  }
  hub.on('term:data', countTap)

  await win.webContents.executeJavaScript(`window.__e2eStart(${n})`, true)
  const okFive = await waitUntil(async () => (await pollE2EState(win)).created >= Math.min(5, n), 60000)
  if (!okFive) console.error('E2E_WARN: 5-tab milestone timeout')
  await snap('02-tabs5')

  const done = await waitUntil(async () => (await pollE2EState(win)).done, 180000)
  const st = await pollE2EState(win)
  hub.off('term:data', countTap)
  await snap('03-all-tabs')
  console.log(`E2E_TABS_DONE created=${st.created} errors=${st.errors.length} backendEvents=${backendEvents}`)

  const stress = argvHas('--stress-output')
  const diagnostics = async () =>
    JSON.parse(await win.webContents.executeJavaScript('window.api.diagnostics()'))
  const pluginStress = stress && process.env.TM_STRESS_PLUGINS === '1'
  if (pluginStress) await verifyLoad(win, ctx)
  const extended = stress && process.env.TM_PERF === '1'
  const rounds = extended ? 600 : 100
  const before = stress ? await diagnostics() : null
  const rendererPid = win.webContents.getOSProcessId()
  const rendererCpu = () => app.getAppMetrics().find((m) => m.pid === rendererPid)?.cpu.cumulativeCPUUsage
  const rendererStart = extended ? rendererCpu() : undefined
  const began = Date.now()
  const cpu = process.cpuUsage()
  const loop = extended ? monitorEventLoopDelay({ resolution: 5 }) : undefined
  loop?.enable()
  if (stress) {
    const ids = (await win.webContents.executeJavaScript('window.__e2eTabIds()')) as string[]
    if (ids.length !== n + 1) throw Error('压力测试标签数不符')
    // 两个隐藏终端各 10 万行，输出期间向最后一个终端注入真实按键。
    const targets = ids.slice(0, 2)
    await win.webContents.executeJavaScript('window.__e2eWatchLoad(' + JSON.stringify(targets) + ')')
    for (const [index, id] of targets.entries()) {
      backend.write(
        id,
        // 独立起行，避免 shell 的 bracketed paste 结束序列与第一条数据共享一行。
        `printf '\\n'; for i in {0..${rounds - 1}}; do seq -f 'LOAD_${index}_%06.0f____________________________________' ` +
          "$((i*1000+1)) $((i*1000+1000)); sleep 0.025; done; printf 'LOAD_DONE_%d\\n' " +
          rounds * 1000 +
          '\r'
      )
    }
  }

  // 真实键盘注入（外部 xdotool 盯 E2E_XDO_MARKER 行动作），验证 GUI 输入链路
  const xdoMarker = `XDO_${randomUUID().slice(0, 8)}`
  let seen = false
  let keyboardTail = ''
  const tap = (id: string, d: string) => {
    if (id !== st.activeId) return
    keyboardTail = (keyboardTail + d).slice(-1024)
    if (keyboardTail.includes(xdoMarker)) seen = true
  }
  hub.on('term:data', tap)
  await win.webContents.executeJavaScript('window.__e2eFocus && window.__e2eFocus()', true)
  console.log(`E2E_XDO_MARKER ${xdoMarker}`)
  let xdoOk = await waitUntil(() => seen, 8000, 200)
  let guiMethod = xdoOk ? 'xtest' : ''
  if (!xdoOk) {
    // X 层注入失败（无窗口管理器协作）时，退化为渲染层键盘/粘贴 API 注入
    await win.webContents.executeJavaScript(`window.__e2eType && window.__e2eType('echo ${xdoMarker}')`, true)
    await win.webContents.executeJavaScript('window.__e2eEnter && window.__e2eEnter()', true)
    xdoOk = await waitUntil(() => seen, 4000, 200)
    guiMethod = xdoOk ? 'synthetic-keyboard' : ''
  }
  if (!xdoOk) {
    await win.webContents.executeJavaScript(
      `window.__e2ePaste && window.__e2ePaste('echo ${xdoMarker}')`,
      true
    )
    await win.webContents.executeJavaScript('window.__e2eEnter && window.__e2eEnter()', true)
    xdoOk = await waitUntil(() => seen, 4000, 200)
    guiMethod = xdoOk ? 'paste-api' : ''
  }
  hub.off('term:data', tap)
  await snap('04-after-typing')

  if (stress) {
    const samples: number[] = await win.webContents.executeJavaScript(
      'window.__e2eLatency(' + JSON.stringify(st.activeId) + (extended ? ',1000,0)' : ',32)')
    )
    const echo = {
      count: samples.length,
      p50: percentile(samples, 50),
      p95: percentile(samples, 95),
      ...(extended ? { p99: percentile(samples, 99), above50: samples.filter((v) => v > 50).length } : {}),
      max: Math.max(...samples)
    }
    const inputCpu = process.cpuUsage(cpu)
    const inputMs = Date.now() - began
    loop?.disable()
    const finished = await waitUntil(
      () =>
        win.webContents.executeJavaScript(
          `[0,1].every(i => window.__e2ePaneHas(i,'LOAD_DONE_${rounds * 1000}'))`
        ),
      60000,
      100
    )
    const streams: { rows: number; errors: number }[] =
      await win.webContents.executeJavaScript('window.__e2eFinishLoad()')
    const lines = streams.reduce((sum, stream) => sum + stream.rows, 0)
    const after = await diagnostics()
    const chunks = after.dataChunks - before.dataChunks
    const messages = after.dataMessages - before.dataMessages
    console.log(
      'E2E_STRESS',
      JSON.stringify({
        tabs: n + 1,
        plugins: pluginStress ? await verifyLoad(win, ctx) : undefined,
        nativeBytes: backend.nativeBytes,
        lines,
        streams,
        echo,
        chunks,
        messages,
        ms: Date.now() - began,
        finished
      })
    )
    if (streams.length !== 2 || streams.some((s) => s.rows !== rounds * 1000 || s.errors !== 0))
      throw Error('后台输出数量、顺序或目标窗格异常')
    if (!finished || messages >= chunks || guiMethod !== 'xtest')
      throw Error('压力测试未完成或 X11 输入未到达')
    if (process.env.TERM_MANAGER_CORE === 'rust' && !backend.nativeBytes) throw Error('native codec idle')
    if (extended && loop) {
      const cpuTotal = process.cpuUsage(cpu)
      const rendererEnd = rendererCpu()
      const expected = argvFlag('--e2e-gpu-vendor')
      if (expected) {
        const renderer = await terminalRenderer(win)
        console.log('E2E_WEBGL_RENDERER', renderer || 'unknown')
        if (!hardwareMatches(renderer, expected)) throw Error('Missing requested hardware renderer')
      }
      const scroll: number[] = await win.webContents.executeJavaScript('window.__e2eScrollTimes()')
      const switching: { first: number; warm: number[] } =
        await win.webContents.executeJavaScript('window.__e2eSwitchTimes()')
      // Synchronous keydown routing only. No keypress, shell round trip or painting.
      const keydownMs = await win.webContents.executeJavaScript(`(() => {
        const started = performance.now()
        if (!window.__e2eType('a'.repeat(200))) throw Error('missing terminal keyboard target')
        return performance.now() - started
      })()`)
      console.log(
        'E2E_PERF',
        JSON.stringify({
          keydownMs,
          firstSwitch: switching.first,
          warmSwitchP95: percentile(switching.warm, 95),
          scrollFrameP95: percentile(scroll, 95),
          mainCpuMs: (cpuTotal.user + cpuTotal.system) / 1000,
          rendererCpuMs:
            rendererEnd === undefined || rendererStart === undefined
              ? null
              : Math.round((rendererEnd - rendererStart) * 1000),
          inputMs,
          inputMainCpuMs: (inputCpu.user + inputCpu.system) / 1000,
          mainLoopMaxMs: loop.max / 1e6,
          mainLoopP99Ms: loop.percentile(99) / 1e6,
          tabReadyP95: percentile(st.tabReady, 95),
          electronPssMiB: await pssMiB()
        })
      )
    }
    // The full stream above is checked at IPC receipt. Verify a contiguous
    // suffix in both xterm buffers too, after all queued slices and switches.
    for (const index of [0, 1]) {
      const tail: string = await win.webContents.executeJavaScript(`window.__e2ePaneTail(${index}, 120)`)
      const expected = Array.from(
        { length: 100 },
        (_, n) =>
          'LOAD_' + index + '_' + (rounds * 1000 - 99 + n).toString().padStart(6, '0') + '_'.repeat(36)
      )
      if (!tail.includes(expected.join('\n'))) throw Error('xterm output tail mismatch in pane ' + index)
    }
    const seconds = Number(argvFlag('--soak-seconds') ?? 0)
    if (!Number.isSafeInteger(seconds) || seconds < 0) throw Error('invalid soak duration')
    if (seconds) await runSoak(win, backend, st.activeId, n + 1, seconds, snapshotMetrics)
  }

  // 设置页截图（--e2e-settings）：打开 → 外观/终端两页截图 → 关闭
  if (argvHas('--e2e-settings')) {
    await win.webContents.executeJavaScript('window.__e2eSettings && window.__e2eSettings(true)', true)
    await delay(500)
    await snap('05-settings')
    await win.webContents.executeJavaScript(
      `document.querySelectorAll('.settings-nav-item')[1]?.click()`,
      true
    )
    await delay(300)
    await snap('06-settings-terminal')
    await win.webContents.executeJavaScript('window.__e2eSettings && window.__e2eSettings(false)', true)
  }

  // 新建按钮的弹出菜单截图（--e2e-newtab-menu）：有默认终端时点箭头，否则点 + 本体
  if (argvHas('--e2e-newtab-menu')) {
    const clicked = (await win.webContents.executeJavaScript(
      `(() => {
        const b = document.querySelector('.newtab-caret') ?? document.querySelector('.newtab-split > .newtab')
        if (b) { b.click(); return b.className }
        return 'no-button'
      })()`,
      true
    )) as string
    console.log(`E2E_NEWTAB_MENU ${clicked}`)
    await delay(300)
    await snap('07-newtab-menu')
    await win.webContents.executeJavaScript(
      `document.querySelector('.menu')?.dispatchEvent(new MouseEvent('mouseleave'))`,
      true
    )
  }

  // 标签右键菜单（--e2e-tab-menu）：固定/取消固定 → 建组（截组头命名编辑态）→
  // 提交组名 → 移入组 → 折叠/展开，每步走真实右键 + 菜单点击链路
  if (argvHas('--e2e-tab-menu')) {
    const drive = async (idx: number, action: string, what: string) => {
      const ok = (await win.webContents.executeJavaScript(
        `window.__e2eTabMenu && window.__e2eTabMenu(${idx}, '${action}')`,
        true
      )) as boolean
      console.log(`E2E_TAB_MENU ${what} ${ok ? 'ok' : 'FAIL'}`)
      await delay(300)
      if (!ok) throw new Error('标签菜单操作失败 ' + what)
    }
    await drive(0, 'pin', 'pin-tab0')
    await snap('05-tab-pinned')
    await drive(0, 'pin', 'unpin-tab0')
    await drive(1, 'new-group', 'new-group-tab1')
    await snap('06-group-editing')
    await drive(0, 'commit-name', 'commit-group-name')
    await snap('07-group-named')
    await drive(2, 'move', 'move-tab2-into-group')
    await snap('08-group-two-tabs')
    await drive(0, 'group-head', 'collapse-group')
    await snap('09-group-collapsed')
    await drive(0, 'group-head', 'expand-group')
  }

  // 空闲态采样：全部标签就绪、无输入 3 秒后的 CPU/内存
  await delay(3000)
  const idleMetrics = snapshotMetrics()

  const metrics = snapshotMetrics()
  // 渲染层事件接收探针：主进程发合成事件，渲染层注册一次性监听
  const probePromise = win.webContents.executeJavaScript(
    `new Promise(res => { const off = window.api.onData((id, d) => { off(); res(id + '|' + d) }); setTimeout(() => res('PROBE_TIMEOUT'), 2500) })`,
    true
  ) as Promise<string>
  await delay(200)
  win.webContents.send('term:data', 'PROBE_ID', 'PROBE_DATA')
  const probeResult = await probePromise
  const result = {
    requestedTabs: n,
    createdTabs: st.created,
    errors: st.errors,
    backendEvents,
    markersAtMain,
    inputEventsAtMain: ctx.inputCount(),
    rendererProbe: probeResult,
    echoLatencyMs: {
      p50: percentile(st.latencies, 50),
      p95: percentile(st.latencies, 95),
      max: st.latencies.length ? Math.max(...st.latencies) : 0
    },
    tabReadyP95: percentile(st.tabReady, 95),
    guiKeystrokeOk: xdoOk,
    guiMethod,
    metrics,
    idleMetrics
  }
  console.log('E2E_RESULT ' + JSON.stringify(result))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(xdoOk && st.errors.length === 0 && done ? 0 : 1)
  }
}

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0
  const s = [...sorted].sort((a, b) => a - b)
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]
}
