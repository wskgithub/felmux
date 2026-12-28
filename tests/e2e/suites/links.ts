import { app, BrowserWindow, clipboard, ipcMain } from 'electron'
import { randomUUID } from 'crypto'
import { mkdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import type { SuiteContext } from './context'
import { delay, argvFlag, waitUntil, argvHas } from './helpers'

// ── 链接与 OSC 52 回归（--e2e-links）：URL 检测（addon-web-links）与 OSC 8
// 超链接点击经主进程白名单出口（api.openExternal 换记录桩断言，真实打开会拉
// 起浏览器）；OSC 52 走真实全链路——printf 产出序列 → pane 原始输出 → %output
// 透传 → xterm parser → 渲染层 handler → clipboard IPC → 主进程 clipboard 读取
// 断言。覆盖 UTF-8 解码、序列不落 buffer、1 MiB 上限、'?' 读查询不响应、设置页
// 开关真实点击。URL/链接文本独占一行（printf 换行输出），列偏移不受提示符宽
// 字符影响 ──
export async function runLinksSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend } = ctx
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const json = async <T>(expr: string) => JSON.parse(await js<string>(`JSON.stringify(${expr})`))
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_LINKS ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const outDir = argvFlag('--e2e-out') ?? join(app.getPath('userData'), 'e2e')
  mkdirSync(outDir, { recursive: true })
  const snap = async (name: string) => {
    const img = await win.webContents.capturePage()
    writeFileSync(join(outDir, `links-${name}.png`), img.toPNG())
    console.log(`E2E_SNAP links-${name}`)
  }
  const b64 = (s: string) => Buffer.from(s, 'utf8').toString('base64')
  const paneHas = (sub: string) => json<boolean>(`window.__e2ePaneHas(0, ${JSON.stringify(sub)})`)
  // 链接点击 = 先 hover（linkifier 的 provideLinks 异步）再按下抬起；坐标由
  // 渲染层 __e2eLinkPoint 按终端实际渲染网格换算
  const mouse = (type: 'mouseMove' | 'mouseDown' | 'mouseUp', x: number, y: number) =>
    win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
  const clickLink = async (sub: string, snapName?: string): Promise<boolean> => {
    const p = await json<{ visible: boolean; x?: number; y?: number } | null>(
      `window.__e2eLinkPoint && window.__e2eLinkPoint(${JSON.stringify(sub)})`
    )
    if (!p?.visible || p.x === undefined || p.y === undefined) return false
    mouse('mouseMove', p.x, p.y)
    await delay(500)
    if (snapName) await snap(snapName) // hover 态快照（下划线装饰已绘制）
    mouse('mouseDown', p.x, p.y)
    mouse('mouseUp', p.x, p.y)
    return true
  }
  const setViaSettingsPage = async (on: boolean): Promise<boolean> => {
    await js('window.__e2eSettings && window.__e2eSettings(true)')
    await delay(300)
    await js(`document.querySelectorAll('.settings-nav-item')[1]?.click()`)
    await delay(200)
    const ok = await js<boolean>(
      `(() => { const cb = document.querySelector('[data-setting="osc52Copy"]'); ` +
        `if (!cb) return false; if (cb.checked !== ${on}) cb.click(); return cb.checked === ${on} })()`
    )
    await delay(150)
    await js('window.__e2eSettings && window.__e2eSettings(false)')
    await delay(150)
    return ok
  }

  // 脚本可以在未显示的窗口里运行。先确认首次启动已映射窗口，避免截图一直等待。
  if (!(await waitUntil(() => win.isVisible(), 5000, 100))) throw Error('未显示初始窗口')
  check('window-visible', true)

  // 裸启动的默认标签即测试标签（单 tab，idx 0）
  const ids = await json<string[]>('window.__e2eIds()')
  const tid = ids[0] ?? ''
  const ready = `LNKRDY_${randomUUID().slice(0, 8)}`
  backend.write(tid, `echo ${ready}\r`)
  check('shell-ready', tid.length > 0 && (await waitUntil(() => paneHas(ready), 10000)), tid)

  // 1) OSC 52 全链路：printf 产出序列（敲进 shell 的只是纯 ASCII 文本）→ 主进程剪贴板
  //（Electron 44 起 clipboard 异步化，读取一律 await）
  const mk1 = `L52A_${randomUUID().slice(0, 8)}`
  backend.write(tid, `printf '\\033]52;c;${b64(mk1)}\\007'\r`)
  check('osc52-roundtrip', await waitUntil(async () => (await clipboard.readText()) === mk1, 8000, 200))

  // 2) UTF-8 解码：中文 + emoji 的 base64 精确还原
  const mk2 = `L52U_中文剪贴板🎉_${randomUUID().slice(0, 8)}`
  backend.write(tid, `printf '\\033]52;c;${b64(mk2)}\\007'\r`)
  check('osc52-unicode', await waitUntil(async () => (await clipboard.readText()) === mk2, 8000, 200))

  // 3) 序列被 parser 消费：解码后的文本不落 buffer（回显行只有 base64 形态）
  check('osc52-consumed', !(await paneHas(mk2)))

  // 4) 读查询（Pd='?'）不响应：剪贴板不变、不崩、pane 仍可交互
  const mk4 = `L52Q_${randomUUID().slice(0, 8)}`
  backend.write(tid, `printf '\\033]52;c;?\\007'; echo ${mk4}\r`)
  await delay(800)
  check(
    'osc52-query-ignored',
    (await clipboard.readText()) === mk2 && (await paneHas(mk4)),
    `len=${(await clipboard.readText()).length}`
  )

  // 5) 刚好 1 MiB 和多一个字节时，带填充的 base64 长度相等。
  // 用管道生成载荷，避免 shell 展开百万个参数。只在 xterm 解析完终止符后检查；
  // 将标记拆成两段，避免命令自身的回显提前满足等待条件。
  const sendLarge = async (size: number) => {
    const token = randomUUID().slice(0, 8)
    backend.write(
      tid,
      `printf '\\033]52;c;'; head -c ${size} /dev/zero | tr '\\000' x | base64 -w0; ` +
        `printf '\\007\\nL52END_%s\\n' ${token}\r`
    )
    return waitUntil(() => paneHas('L52END_' + token), 12000, 100)
  }
  const limit = 1 << 20
  const exact = await sendLarge(limit)
  const copied = await clipboard.readText()
  check('osc52-limit', exact && copied === 'x'.repeat(limit), 'len=' + copied.length)
  await clipboard.writeText(mk2)
  check('osc52-over-one', (await sendLarge(limit + 1)) && (await clipboard.readText()) === mk2)
  check('osc52-cap', (await sendLarge(1500000)) && (await clipboard.readText()) === mk2)

  // 6) 设置页开关：真实点击关掉后新序列不再写剪贴板，恢复后设置回原值
  const prevOsc52 = (await js<{ osc52Copy: boolean }>('window.api.getSettings()')).osc52Copy
  check('osc52-toggle-off', (await setViaSettingsPage(false)) === true)
  const mk6 = `L52T_${randomUUID().slice(0, 8)}`
  backend.write(tid, `printf '\\033]52;c;${b64(mk6)}\\007'\r`)
  await delay(1000)
  check('osc52-off-kept', (await clipboard.readText()) === mk2)
  if (prevOsc52 !== false) await setViaSettingsPage(true)

  // 7) URL 检测点击：echo 出的 https 链接 → 真实鼠标链路 → openExternal。换桩在
  //    主进程：window.api 是 contextBridge 代理，主世界不可写（渲染层 monkeypatch
  //    必抛 TypeError）；直接替换 shell:openExternal 监听记录 URL，渲染层链路
  //    （TermView → preload → IPC）全真实，也不真拉起系统浏览器
  let lastOpened = ''
  ipcMain.removeAllListeners('shell:openExternal')
  ipcMain.on('shell:openExternal', (_e, url: unknown) => {
    if (typeof url === 'string') lastOpened = url
  })
  const rnd = randomUUID().slice(0, 8)
  const url1 = `https://links-e2e-${rnd}.example.com/path?q=1`
  // 逐行编码再输出，避免定位到 shell 对 printf 命令本身的回显。
  const printLink = async (text: string, label = text) => {
    backend.write(tid, "printf %s '" + b64(text + '\n') + "' | base64 -d\r")
    if (!(await waitUntil(() => paneHas(label), 8000))) throw Error('Link output missing')
  }
  await printLink(url1)
  check(
    'weblink-click',
    (await clickLink(url1, 'url-hover')) && (await waitUntil(() => lastOpened === url1, 5000, 150)),
    url1
  )

  // 8) OSC 8 超链接：printf 包裹（ST 终止符）→ 点击可见文本 → 打开的是链接 URI
  const url2 = `https://osc8-e2e-${rnd}.example.com/deep`
  const label2 = `OSC8LINK${rnd}`
  await printLink('\x1b]8;;' + url2 + '\x1b\\' + label2 + '\x1b]8;;\x1b\\', label2)
  check(
    'osc8-click',
    (await clickLink(label2)) && (await waitUntil(() => lastOpened === url2, 5000, 150)),
    url2
  )

  // 9) 未支持的 OSC 8 协议不能交给系统或本地文件面板。
  const label3 = `BADLINK${rnd}`
  await printLink('\x1b]8;;ssh://example.invalid/tmp/a.png\x1b\\' + label3 + '\x1b]8;;\x1b\\', label3)
  const clickedSsh = await clickLink(label3)
  await delay(700)
  check('osc8-ssh-ignored', clickedSsh && lastOpened === url2)

  // 10) 纯文本非 http URL：addon 正则只认 https?，点击无动作
  const ftp = `ftp://ftp-e2e-${rnd}.example.com/x`
  await printLink(ftp)
  const clickedFtp = await clickLink(ftp)
  await delay(700)
  check('weblink-http-only', clickedFtp && lastOpened === url2)

  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_LINKS_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}
