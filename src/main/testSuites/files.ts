import { app, BrowserWindow, clipboard } from 'electron'
import { existsSync, lstatSync, symlinkSync, mkdirSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { pathToFileURL } from 'url'
import { pluginFsCall } from '../pluginFs'
import type { SuiteContext } from './context'
import { delay, argvFlag, pressKey, argvHas } from './helpers'

// ── 官方文件面板插件回归（--e2e-files，冷启动带 --open-dir=<fixture>）──
// 覆盖面：内置插件分发加载（builtin/panel/fs 声明）→ fs 权限弹窗（含 fs 文案）
// → 允许落盘 + 帧挂载 → 面板开合 → 帧内浏览/导航/过滤/预览（WebFrameMain 直
// 执行 JS 断言，键位合成走帧内 dispatchEvent）→ 终端联动（贴路径/cd/新标签
// 落真实 pane）→ 文件操作（新建/改名/回收站删除，主进程侧核盘）→ fs gate
// 的权限与路径防御（未授权拒/坏 op/坏路径/超限）→ 禁用态 gate 拒绝。
// fixture 目录树内容确定：a-dir/（含 inner.txt）、z-dir/、.hidden、a.txt、
// b.txt、bin.dat（含 NUL）、img.png（最小合法 PNG）、大目录不在此覆盖
export async function runFilesSequence(win: BrowserWindow, ctx: SuiteContext): Promise<void> {
  const { backend, plugins, pluginState, fsDeps } = ctx
  const { FILES_E2E_FIXTURE, FILES_E2E_UD } = ctx.fixtures
  const js = <T>(expr: string): Promise<T> => win.webContents.executeJavaScript(expr, true) as Promise<T>
  const outDir = argvFlag('--e2e-out') ?? join(app.getPath('userData'), 'e2e')
  mkdirSync(outDir, { recursive: true })
  const results: string[] = []
  const check = (name: string, ok: boolean, extra = ''): void => {
    results.push(ok ? name : `FAIL:${name}`)
    console.log(`E2E_FILES ${name} ${ok ? 'ok' : 'FAIL'}${extra ? ' ' + extra : ''}`)
  }
  const waitUntil = async (fn: () => Promise<boolean>, ms: number, step = 200): Promise<boolean> => {
    const t0 = Date.now()
    while (Date.now() - t0 < ms) {
      if (await fn()) return true
      await delay(step)
    }
    return await fn()
  }
  // 帧内执行 JS（executeJavaScript 只进主框架，tmplug 子帧经 WebFrameMain 定位）
  const frameFor = (pid: string) =>
    win.webContents.mainFrame.frames.find((f) => f.url.startsWith(`tmplug://${pid}/`))
  const fjs = async <T>(pid: string, expr: string): Promise<T | null> => {
    const f = frameFor(pid)
    if (!f) return null
    return (await f.executeJavaScript(expr, true)) as T
  }
  // 帧内合成一次 keydown（聚焦 INPUT 时直达输入框，Enter/Escape 走其处理器）
  const key = async (k: string): Promise<void> => {
    await fjs(
      'files',
      `(function(){var t=document.activeElement&&document.activeElement.tagName==='INPUT'?document.activeElement:document;t.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true}));return 1})()`
    )
    await delay(120)
  }
  // 帧内合成带 Ctrl 的 keydown（Ctrl+A 全选；固定派发到 document——INPUT 聚
  // 焦时浏览器原生全选语义不归套件模拟）
  const keyCtrl = async (k: string): Promise<void> => {
    await fjs(
      'files',
      `(function(){document.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},ctrlKey:true,bubbles:true,cancelable:true}));return 1})()`
    )
    await delay(120)
  }
  // 帧内向聚焦 INPUT 设值并触发 input（过滤/新建/改名的文本注入）
  const type = async (text: string): Promise<void> => {
    await fjs(
      'files',
      `(function(){var el=document.activeElement;if(el&&el.tagName==='INPUT'){el.value=${JSON.stringify(text)};el.dispatchEvent(new Event('input',{bubbles:true}))}return 1})()`
    )
    await delay(120)
  }
  const snapOf = () =>
    fjs<Record<string, unknown>>('files', 'window.__e2ePlugin ? window.__e2ePlugin() : null')

  const FIX = FILES_E2E_FIXTURE
  const osc = (file: string, label: string) =>
    '\x1b]8;;' + pathToFileURL(file).href + '\x1b\\' + label + '\x1b]8;;\x1b\\'
  const clickOutput = async (line: string, label = line) => {
    const [id] = await js<string[]>('window.__e2eIds()')
    if (!id) return false
    // Keep searchable text out of shell echo. Click the actual xterm output via Electron.
    backend.write(id, "printf %s '" + Buffer.from(line + '\n').toString('base64') + "' | base64 -d\r")
    const point = () =>
      js<{ visible: boolean; x: number; y: number } | null>(
        'window.__e2eLinkPoint(' + JSON.stringify(label) + ')'
      )
    if (!(await waitUntil(async () => !!(await point())?.visible, 3000, 50))) return false
    const { x, y } = (await point())!
    win.webContents.sendInputEvent({ type: 'mouseMove', x, y })
    await delay(150)
    for (const type of ['mouseDown', 'mouseUp'] as const) {
      win.webContents.sendInputEvent({ type, x, y, button: 'left', clickCount: 1 })
    }
    return true
  }

  // 1) 注册表：内置目录的 files 被加载，声明与展示位齐全
  plugins.refresh()
  const list0 = plugins.list()
  const filesInfo = list0.find((p) => p.id === 'files')
  check(
    'builtin-loaded',
    !!filesInfo &&
      filesInfo.builtin === true &&
      filesInfo.panel?.title === '文件' &&
      filesInfo.permissions?.fs?.includes('read') === true &&
      filesInfo.permissions?.fs?.includes('write') === true &&
      filesInfo.permDecision?.decided === false,
    JSON.stringify({ found: !!filesInfo })
  )

  // 2) fs gate（未授权态）：声明了但用户未批准——读/写全拒
  const deniedList = await pluginFsCall(fsDeps, 'files', 'list', [FIX])
  const deniedWrite = await pluginFsCall(fsDeps, 'files', 'write', [join(FIX, 'x.txt'), 'x'])
  const badOp = await pluginFsCall(fsDeps, 'files', 'nope', [FIX])
  check(
    'fs-gate-denied',
    deniedList.ok === false &&
      String(deniedList.error).includes('not granted') &&
      deniedWrite.ok === false &&
      badOp.ok === false &&
      String(badOp.error).includes('unknown op'),
    JSON.stringify({ deniedList, deniedWrite, badOp })
  )

  // 3) 权限弹窗：files 声明 fs → 首次加载弹批准框（文案含文件系统权益行），
  //    批准前帧不挂（未决策插件不进面板/隐藏容器）
  check('lazy-files', await js<boolean>("!document.querySelector('.perm-card, .plugin-panel-frame')"))
  check('terminal-click', await clickOutput(osc(join(FIX, 'img.png'), '图片预览'), '图片预览'))
  const promptShown = await waitUntil(
    async () => (await js<boolean>("!!document.querySelector('.perm-card')")) === true,
    8000,
    200
  )
  const promptText = await js<string>("document.querySelector('.perm-card')?.textContent ?? ''")
  const domNoFrame = await js<{ frames: number }>('window.__e2ePanelDom()')
  await js("document.querySelector('[data-key=perm-allow]')?.click()")
  const frameMounted = await waitUntil(
    async () => (await js<{ frames: number }>('window.__e2ePanelDom()')).frames === 1,
    8000,
    200
  )
  check(
    'perm-prompt-allow',
    promptShown && promptText.includes('文件系统') && domNoFrame.frames === 0 && frameMounted,
    JSON.stringify({ promptShown, promptText: promptText.slice(0, 80), domNoFrame, frameMounted })
  )

  // 4) 决策落盘：plugin-permissions.json 的声明快照含 fs 双档（改声明会重弹）
  const permFile = JSON.parse(readFileSync(join(FILES_E2E_UD, 'plugin-permissions.json'), 'utf-8')) as {
    grants?: Record<string, { declaredFs?: string[]; fs?: string[] }>
  }
  const g = permFile.grants?.['files']
  check(
    'perm-persisted',
    !!g &&
      g.declaredFs?.includes('read') === true &&
      g.declaredFs?.includes('write') === true &&
      g.fs?.length === 2,
    JSON.stringify({ g })
  )

  check(
    'terminal-osc8-after-grant',
    await waitUntil(async () => {
      const state = await snapOf()
      return state?.cwd === FIX && state.sel === 'img.png' && state.preview === 'image'
    }, 4000)
  )
  await key('Home')
  await js('window.__e2ePanelToggle()')
  await delay(160)
  // 真实快捷键必须把焦点从终端移交给面板，Esc 再还给终端。
  await js("document.querySelector('.xterm-helper-textarea')?.focus()")
  await pressKey(win, 'G', ['ctrl', 'shift'])
  check(
    'panel-focus',
    await waitUntil(
      () => js<boolean>("document.activeElement?.classList.contains('plugin-panel-frame')"),
      3000
    )
  )
  const opened = await js<{ exists: boolean; open: boolean; frames: number }>('window.__e2ePanelDom()')
  // sendInputEvent 强制投给主框架，先确认跨进程子帧实际获焦，再在帧内派发。
  check('panel-frame-focused', (await fjs<boolean>('files', 'document.hasFocus()')) === true)
  await key('Escape')
  check(
    'panel-return-focus',
    await waitUntil(
      () => js<boolean>("document.activeElement?.classList.contains('xterm-helper-textarea')"),
      3000
    )
  )
  const closed = await js<{ open: boolean; frames: number }>('window.__e2ePanelDom()')
  await js('window.__e2ePanelToggle()')
  check(
    'panel-toggle',
    opened.exists && opened.open && opened.frames === 1 && !closed.open && closed.frames === 1,
    JSON.stringify({ opened, closed })
  )

  // 6) 初始目录 = 活动终端 cwd（--open-dir 启动 → fixture）；导航与返回
  await waitUntil(async () => (await snapOf())?.cwd === FIX, 8000, 200)
  const s0 = await snapOf()
  check('initial-cwd', s0?.cwd === FIX && Number(s0?.count) === 6, JSON.stringify(s0))
  // 6b) 布局几何：渲染行的视口 top 必须严格递增（行曾因绝对定位未写 top 全部
  //     叠在顶端——状态快照照不见的纯视觉缺陷，用几何量守）；空态遮罩不误显；
  //     预览默认展开
  const geo = (await snapOf()) as { rowTops?: number[]; emptyShown?: boolean; pvFold?: boolean } | null
  const tops = Array.isArray(geo?.rowTops) ? (geo.rowTops as number[]) : []
  check(
    'dom-geometry',
    tops.length >= 2 &&
      tops.every((t, i, a) => i === 0 || t > a[i - 1]) &&
      geo?.emptyShown === false &&
      geo?.pvFold === false,
    JSON.stringify({ rowTops: tops, emptyShown: geo?.emptyShown, pvFold: geo?.pvFold })
  )
  // 目录优先字母序：a-dir, z-dir, a.txt, b.txt, bin.dat, img.png（.hidden 默认隐藏）
  const sel0 = String(s0?.sel)
  await key('j')
  const s1 = await snapOf()
  await key('j')
  const s2 = await snapOf()
  check(
    'nav-keys',
    sel0 === 'a-dir' && s1?.sel === 'z-dir' && s2?.sel === 'a.txt',
    JSON.stringify({ sel0, s1: s1?.sel, s2: s2?.sel })
  )

  // 进入/返回：Enter 进 a-dir（cwd 变化），h 返回且选中回 a-dir（select 机制）
  await key('Home')
  await key('Enter')
  const sIn = await snapOf()
  await key('h')
  const sBack = await snapOf()
  check(
    'nav-enter-back',
    sIn?.cwd === join(FIX, 'a-dir') && sBack?.cwd === FIX && sBack?.sel === 'a-dir',
    JSON.stringify({ sIn: sIn?.cwd, sBack })
  )

  const action = (id: string) => fjs('files', "document.getElementById('" + id + "').click()")
  await action('back')
  check('toolbar-back', await waitUntil(async () => (await snapOf())?.cwd === join(FIX, 'a-dir'), 2500))
  await action('forward')
  check('toolbar-forward', await waitUntil(async () => (await snapOf())?.cwd === FIX, 2500))
  await action('path')
  check('toolbar-path', (await snapOf())?.mode === 'goto')
  await key('Escape')
  await action('search')
  check('toolbar-search', (await snapOf())?.mode === 'filter')
  await key('Escape')
  // 7) 过滤：/ 进入过滤模式（直接打字进模式但合成键不产字符，文本经 type 注
  //    入），子序列匹配收敛到唯一项；Esc 清除回到全量
  await key('/')
  await type('bin')
  const sF = await snapOf()
  await key('Escape')
  const sF0 = await snapOf()
  check(
    'filter-typo',
    sF?.filter === 'bin' &&
      sF?.sel === 'bin.dat' &&
      Number(sF?.count) === 1 &&
      sF0?.filter === '' &&
      Number(sF0?.count) === 6,
    JSON.stringify({ sF, sF0: sF0?.count })
  )

  // 8) 预览：目录（子项概览）/ 文本 / 二进制 / 图片，选中即换（防抖后）
  const pv = async (j: number): Promise<string | null> => {
    await key('Home')
    for (let i = 0; i < j; i++) await key('j')
    await delay(400)
    return String((await snapOf())?.preview)
  }
  const pvDir = await pv(0)
  const pvText = await pv(2)
  const pvBin = await pv(4)
  const pvImg = await pv(5)
  check(
    'preview-kinds',
    pvDir === 'dir' && pvText === 'text' && pvBin === 'binary' && pvImg === 'image',
    JSON.stringify({ pvDir, pvText, pvBin, pvImg })
  )

  // 真实解码和布局。仅通过 kind 不能发现图片破损、CSP 或零尺寸问题。
  const view = (expr: string) => fjs<boolean>('files', expr).then(Boolean)
  const clickPreview = (action: string) =>
    view(`document.querySelector('[data-action="${action}"]')?.click()`)
  const loaded = (kind: string) =>
    waitUntil(() => view(`document.querySelector('#preview')?.dataset.kind === '${kind}'`), 3000, 50)
  const previewRect = () =>
    js<Electron.Rectangle>(`(() => {
      const r = document.querySelector('.plugin-panel-frame').getBoundingClientRect()
      return { x:Math.floor(r.x), y:Math.floor(r.y), width:Math.floor(r.width), height:Math.floor(r.height) }
    })()`)
  const snapPreview = async (name: string) => {
    if (!argvFlag('--e2e-out')) return
    await delay(150)
    writeFileSync(
      join(outDir, 'files-' + name + '.png'),
      (await win.webContents.capturePage(await previewRect())).toPNG()
    )
  }
  check('png-decoded', await view(`document.querySelector('.pv-image img')?.naturalWidth === 1`))
  const gallery = join(FILES_E2E_UD, 'preview')
  mkdirSync(gallery)
  const put = (file: string, content: Buffer | string) => writeFileSync(join(gallery, file), content)
  put('Felmux.PNG', readFileSync('build/icon.png'))
  put('Logo.svg', readFileSync('build/mark.svg'))
  put('Broken.jpg', 'Not an image')
  put('Large.png', Buffer.alloc(8_000_001))
  put('Example.JSON', '{"id":9007199254740993,"list":[1,2]}')
  put(
    'Notes.md',
    [
      '<h1><img src="icon.png">Felmux</h1>',
      '[![CI](badge.svg)](workflow)',
      '## Workspace',
      '- **CLI** and `tmux`',
      '- <script>Text</script>',
      '[Read more](README.md)',
      '| Name | State |',
      '| --- | --- |',
      '| Files | Ready |',
      '```sh',
      'ls',
      '```'
    ].join('\n')
  )
  put('Invalid.json', '{"x":')
  put(
    'Report.HTML',
    `<!doctype html><html><head><style>
    body{background:#f1f7fd;color:#192541} main{border-radius:12px;padding:18px;background:white;border-top:5px solid #00705e}
    h1{color:rgb(0,112,94);font-size:22px;margin:0}p{margin:4px 0}
    </style><meta http-equiv="refresh" content="0;url=about:blank"></head>
    <body onload="document.body.remove()"><main><h1>Felmux</h1>
    <p style="font-weight:700;background:#c3f0e9">Workspace overview</p>
    <p>3 tabs · 2 projects · 1 running task</p></main>
    <script>document.body.remove()</script><iframe></iframe>
    <form><input></form><a href="file:///tmp/">Link</a>
    <img src="https://example.invalid/test.png" onerror="document.body.remove()"></body></html>`
  )
  const go = async (path: string) => {
    await key(':')
    await type(path)
    await key('Enter')
  }
  const show = async (file: string, kind: string) => {
    await go(join(gallery, file))
    return loaded(kind)
  }
  check(
    'preview-actual-image',
    (await show('Felmux.PNG', 'image')) &&
      (await waitUntil(
        () =>
          view(`(() => {
      const img = document.querySelector('.pv-image img')
      return img?.complete && img.naturalHeight > 100 && img.clientHeight > 50 &&
        img.clientHeight <= img.parentElement.clientHeight && document.querySelector('.pv-info').textContent.includes('×')
    })()`),
        2000,
        60
      ))
  )
  await snapPreview('image')
  await clickPreview('actual')
  check(
    'preview-zoom',
    await view(`(() => {
    const img = document.querySelector('.pv-image img')
    return img?.clientWidth === img?.naturalWidth && img?.clientWidth > 0
  })()`)
  )
  await clickPreview('fit')
  await key('Enter')
  check(
    'preview-expand',
    await view(
      "document.querySelector('#list').hidden && document.querySelector('#preview').classList.contains('expanded')"
    )
  )
  await key('Escape')
  check(
    'preview-restore',
    await view("!document.querySelector('#list').hidden && !!document.querySelector('.pv-image img')")
  )
  await clickPreview('fold')
  await go(join(gallery, 'Logo.svg'))
  await delay(160)
  check(
    'preview-folded',
    await view(
      "document.querySelector('#preview.folded') && !document.querySelector('.pv-body').childElementCount"
    )
  )
  await clickPreview('fold')
  check(
    'preview-svg',
    await waitUntil(() => view("document.querySelector('.pv-image img')?.naturalWidth > 0"), 2000, 60)
  )
  check('preview-decode-error', await show('Broken.jpg', 'broken'))
  check('preview-large-image', await show('Large.png', 'oversize'))
  check(
    'preview-markdown',
    (await show('Notes.md', 'markdown')) &&
      (await view(
        "document.querySelector('.pv-markdown h1')?.textContent === 'Felmux' && !!document.querySelector('.pv-markdown li strong') && !document.querySelector('.pv-markdown script,.pv-markdown img') && document.querySelector('.md-badges span')?.textContent === 'CI' && document.querySelector('.pv-markdown td')?.textContent === 'Files' && document.querySelector('.md-link')?.textContent === 'Read more'"
      ))
  )
  check(
    'preview-json',
    (await show('Example.JSON', 'json')) &&
      (await view(
        "document.querySelector('.pv-source').textContent.includes('9007199254740993') && document.querySelector('.pv-source').textContent.split('\\n').length > 3"
      ))
  )
  await view("document.querySelector('[data-action=copy]').focus()")
  await clickPreview('copy')
  check('preview-copy', (await clipboard.readText()).includes('9007199254740993'))
  check(
    'preview-invalid-json',
    (await show('Invalid.json', 'text')) &&
      (await view("document.querySelector('.pv-info').textContent.includes('JSON')"))
  )
  check(
    'preview-html',
    (await show('Report.HTML', 'html')) &&
      (await view(`(() => {
    const html = document.querySelector('.pv-html')
    return html?.getAttribute('sandbox') === '' && html.contentDocument === null &&
      !html.srcdoc.includes('example.invalid') && !html.srcdoc.includes('file:///') &&
      !/<(script|iframe|form|input)|onload=|onerror=|http-equiv="refresh"/i.test(html.srcdoc)
  })()`))
  )
  // 脚本被禁用的子帧也会拒绝 executeJavaScript。检查最终绘制的两个色块，
  // 分别覆盖文档样式表和元素内联样式，确认 CSP 没把整个页面变成空白。
  const documentReady = async () => {
    if (!frameFor('files')?.frames.some((f) => f.url === 'about:srcdoc')) return false
    const pixels = (await win.webContents.capturePage(await previewRect())).toBitmap()
    let border = 0
    let highlight = 0
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] === 94 && pixels[i + 1] === 112 && pixels[i + 2] === 0) border++
      if (pixels[i] === 233 && pixels[i + 1] === 240 && pixels[i + 2] === 195) highlight++
    }
    return border > 100 && highlight > 100
  }
  check('preview-html-content', await waitUntil(documentReady, 2500))
  await snapPreview('html')
  await clickPreview('mode')
  check(
    'preview-source',
    await view(
      "!document.querySelector('.pv-html') && document.querySelector('.pv-source')?.textContent.includes('<script>')"
    )
  )
  await clickPreview('mode')
  check('preview-render-again', await waitUntil(documentReady, 2500))
  await key('r')
  check('preview-reload-selection', (await loaded('html')) && (await snapOf())?.sel === 'Report.HTML')
  await key('/')
  await type('NoMatches')
  check(
    'preview-no-matches',
    await view("document.querySelector('#preview').hidden && !document.querySelector('.pv-html')")
  )
  await type('Felmux')
  check('preview-live-filter', (await loaded('image')) && (await snapOf())?.sel === 'Felmux.PNG')
  await key('Escape')
  const setTheme = async (theme: 'light' | 'dark') => {
    await js('window.__e2eSettings(true)')
    await waitUntil(() => js<boolean>("!!document.querySelector('[data-setting=theme] button')"), 3000)
    await js(`window.__e2eTheme('${theme}')`)
    const applied = await waitUntil(
      () => js<boolean>(`document.documentElement.dataset.theme === '${theme}'`),
      3000
    )
    await js('window.__e2eSettings(false)')
    check('preview-theme-' + theme, applied)
  }
  await setTheme('light')
  const originalWidth = await js<string>("document.querySelector('.plugin-panel').style.width")
  await js("document.querySelector('.plugin-panel').style.width = '260px'")
  await show('Felmux.PNG', 'image')
  check(
    'preview-narrow',
    await waitUntil(
      () =>
        view(`innerWidth <= 260 &&
    !!document.querySelector('[data-action=fit]') &&
    document.querySelector('.pv-bar').scrollWidth <= innerWidth &&
    document.documentElement.scrollWidth <= innerWidth`),
      2000
    )
  )
  await snapPreview('narrow')
  check(
    'preview-resize',
    await view(`(() => {
    const grip = document.querySelector('.pv-grip')
    const preview = document.querySelector('#preview')
    const before = preview.clientHeight
    grip.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowUp',bubbles:true}))
    const grown = preview.clientHeight > before
    grip.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}))
    return grown && preview.clientHeight < before + 10
  })()`)
  )
  await js(`document.querySelector('.plugin-panel').style.width = ${JSON.stringify(originalWidth)}`)
  await setTheme('dark')
  // 选中图像后立即跳到文档，后到的图片结果不能覆盖最新选择。
  await view(`(() => {
    for (const name of ['Felmux.PNG','Logo.svg','Report.HTML','Notes.md']) {
      const row = [...document.querySelectorAll('#list .row')].find(r=>r.querySelector('.nm').textContent===name)
      row?.click()
    }
    return true
  })()`)
  check(
    'preview-last-selection',
    (await loaded('markdown')) &&
      (await view(
        "!!document.querySelector('.pv-markdown h1') && !document.querySelector('.pv-html,.pv-image')"
      ))
  )
  await clickPreview('fold')
  await js('window.__e2ePanelToggle()')
  await delay(150)
  check(
    'terminal-reopen-relative',
    (await clickOutput('./a-dir/inner.txt:3:2')) &&
      (await loaded('text')) &&
      (await snapOf())?.sel === 'inner.txt' &&
      (await js<boolean>('window.__e2ePanelDom().open'))
  )
  check(
    'terminal-keeps-focus',
    await js<boolean>("document.activeElement?.classList.contains('xterm-helper-textarea')")
  )
  check(
    'terminal-absolute-html',
    (await clickOutput(join(gallery, 'Report.HTML'))) &&
      (await loaded('html')) &&
      (await waitUntil(documentReady, 2500))
  )
  put('阅读 笔记.md', '# CLI')
  check(
    'terminal-encoded-markdown',
    (await clickOutput(osc(join(gallery, '阅读 笔记.md'), 'Markdown 阅读'), 'Markdown 阅读')) &&
      (await loaded('markdown')) &&
      (await snapOf())?.sel === '阅读 笔记.md'
  )
  check(
    'terminal-json',
    (await clickOutput(pathToFileURL(join(gallery, 'Example.JSON')).href + '#L2')) &&
      (await loaded('json')) &&
      (await snapOf())?.sel === 'Example.JSON'
  )
  check(
    'terminal-dotfile',
    (await clickOutput('./.hidden')) && (await loaded('text')) && (await snapOf())?.sel === '.hidden'
  )
  check(
    'terminal-missing',
    (await clickOutput('./missing.png')) &&
      (await waitUntil(
        () => view("document.querySelector('#status .msg').textContent.includes('ENOENT')"),
        3000
      ))
  )
  await go(FIX)

  // 9) 终端联动（真实 pane 回显）：c 发 cd（先做——带 \r 独占一条命令行）→
  //    y 贴路径（拼接在执行后的新提示符上，与 c 不互相干扰）→ t 开新标签。
  //    回显经 tmux 往返有时序抖动，轮询断言
  const ids0 = await js<string[]>('window.__e2eIds()')
  await key('Home')
  await key('c') // 选中 a-dir → cd（独立命令行）
  const cdEcho = await waitUntil(
    async () => await js<boolean>('window.__e2ePaneHas(0, "cd ") && window.__e2ePaneHas(0, "a-dir")'),
    5000,
    200
  )
  await pv(2) // 选中 a.txt
  // c 兜底语义：光标在文件上 → cd 到当前浏览目录（「进入目录后把终端带过来」
  // 的主路径，不再要求先 h 退出去选中目录）。必须在 y 之前发：y 把路径文本留
  // 在终端输入行上，随后的 c 会拼接成非法命令（回显折行拆散子串也匹配不到）
  // ——面板写入是盲写语义，不清理输入行。断言带闭合引号，与先前
  // cd '…/a-dir' 的回显可区分
  await key('c')
  const cwdEcho = await waitUntil(
    async () => await js<boolean>(`window.__e2ePaneHas(0, ${JSON.stringify(`cd '${FIX}'`)})`),
    5000,
    200
  )
  await key('y')
  const yankEcho = await waitUntil(
    async () =>
      await js<boolean>('window.__e2ePaneHas(0, "e2e-files-fixture") && window.__e2ePaneHas(0, "a.txt")'),
    5000,
    200
  )
  await key('t')
  const tabOpened = await waitUntil(
    async () => (await js<string[]>('window.__e2eIds()')).length === ids0.length + 1,
    8000,
    300
  )
  check(
    'terminal-actions',
    yankEcho && cdEcho && tabOpened,
    JSON.stringify({ yankEcho, cdEcho, tabOpened, ids0: ids0.length })
  )
  check('cd-cwd-fallback', cwdEcho, JSON.stringify({ cwdEcho }))

  // 10) 文件操作：新建（a + 输入 + Enter）→ 改名（F2）→ 删除（x + y 确认），
  //     全部主进程侧核盘（写路径真实落盘、删除走回收站）。
  //     写守卫：面板 cwd 必须仍在 fixture——前面任何断言回归把导航带偏时，
  //     这里直接判失败并跳过写按键，绝不向真实文件系统落一个字节
  const beforeOps = await snapOf()
  if (beforeOps?.cwd !== FIX) {
    check('file-ops', false, `cwd 走失（${String(beforeOps?.cwd)}），写操作被守卫拦截`)
  } else {
    await key('Home')
    await key('a')
    await type('a.txt')
    await key('Enter')
    const refused = await waitUntil(async () => String((await snapOf())?.msg).includes('未覆盖'), 3000)
    check(
      'create-existing',
      refused && readFileSync(join(FIX, 'a.txt'), 'utf8') === 'alpha file\nwith two lines\n'
    )
    await key('a')
    await type('newfile.txt')
    await key('Enter')
    const created = await waitUntil(() => Promise.resolve(existsSync(join(FIX, 'newfile.txt'))), 5000, 200)
    await key('F2')
    await type('renamed.txt')
    await key('Enter')
    const renamed = await waitUntil(
      async () => !existsSync(join(FIX, 'newfile.txt')) && existsSync(join(FIX, 'renamed.txt')),
      5000,
      200
    )
    check('rename-message', String((await snapOf())?.msg).includes('已改名'))
    await key('x')
    const confirmShown = await snapOf()
    await key('y')
    const trashed = await waitUntil(async () => !existsSync(join(FIX, 'renamed.txt')), 5000, 200)
    check(
      'file-ops',
      created && renamed && !!confirmShown?.confirm && trashed,
      JSON.stringify({ created, renamed, confirm: confirmShown?.confirm, trashed })
    )
  }

  // 11) 隐藏文件开关：. 进列表（count +1）
  const c0 = Number((await snapOf())?.count)
  await key('.')
  const c1 = Number((await snapOf())?.count)
  check('hidden-toggle', c0 === 6 && c1 === 7, JSON.stringify({ c0, c1 }))

  // 11b) 批量选择：Space 勾选 · v 进入可视（移动划区间）· V 提交 ·
  //      Ctrl+A 全选/再按清空
  await key('.') // 隐藏文件关回 6 项基准
  await key('Home')
  await key(' ')
  const bs1 = Number((await snapOf())?.selN)
  await key('j')
  await key(' ')
  const bs2 = Number((await snapOf())?.selN)
  await key('v')
  const bsVis = (await snapOf())?.visual === true
  await key('j')
  await key('V')
  const bs3 = Number((await snapOf())?.selN)
  await keyCtrl('a')
  const bsAll = Number((await snapOf())?.selN)
  await keyCtrl('a')
  const bsNone = Number((await snapOf())?.selN)
  check(
    'bulk-select',
    bs1 === 1 && bs2 === 2 && bsVis && bs3 === 3 && bsAll === 6 && bsNone === 0,
    JSON.stringify({ bs1, bs2, bsVis, bs3, bsAll, bsNone })
  )

  // 11c) 复制/粘贴：选中 a.txt → Y 复制 → 进 z-dir → p 落盘；再 p 跳过已存在
  await key(' ') // 勾选 a.txt（光标停在可视选择结束的 a.txt 上）
  await key('Y')
  const sYank = await snapOf()
  await key('Home')
  await key('j')
  await key('Enter')
  await waitUntil(async () => (await snapOf())?.cwd === join(FIX, 'z-dir'), 5000, 200)
  await key('p')
  const pasted = await waitUntil(() => Promise.resolve(existsSync(join(FIX, 'z-dir', 'a.txt'))), 5000, 200)
  await key('p')
  const skipMsg = await waitUntil(async () => /跳过/.test(String((await snapOf())?.msg ?? '')), 5000, 200)
  check(
    'yank-paste',
    sYank?.clip === 'copy:1' && pasted && skipMsg,
    JSON.stringify({ clip: sYank?.clip, pasted, skipMsg })
  )

  // 11d) 直达路径 + 剪切移动：: 进 a-dir；回 FIX 剪切 b.txt 再 : 过去 p 落位
  await key('h')
  await waitUntil(async () => (await snapOf())?.cwd === FIX, 5000, 200)
  await key(':')
  await type(join(FIX, 'a-dir'))
  await key('Enter')
  await waitUntil(async () => (await snapOf())?.cwd === join(FIX, 'a-dir'), 5000, 200)
  const sGoto = await snapOf()
  await key('h')
  await waitUntil(async () => (await snapOf())?.cwd === FIX, 5000, 200)
  // Y 复制后选中集保留（yazi 习惯）——清空后再标记，cut 断言才只含 b.txt
  await keyCtrl('a')
  await keyCtrl('a')
  await key('Home')
  await key('j')
  await key('j')
  await key('j')
  await key(' ') // 勾选 b.txt
  await key('X')
  const sCut = await snapOf()
  await key(':')
  await type(join(FIX, 'a-dir'))
  await key('Enter')
  await waitUntil(async () => (await snapOf())?.cwd === join(FIX, 'a-dir'), 5000, 200)
  await key('p')
  const moved = await waitUntil(
    async () => !existsSync(join(FIX, 'b.txt')) && existsSync(join(FIX, 'a-dir', 'b.txt')),
    5000,
    200
  )
  check('goto-input', sGoto?.cwd === join(FIX, 'a-dir'), JSON.stringify({ cwd: sGoto?.cwd }))
  check('cut-move', sCut?.clip === 'cut:1' && moved, JSON.stringify({ clip: sCut?.clip, moved }))

  // 11e) 排序：,s 按大小（目录优先在前）· ,d 目录优先开关（目录混入大小序）
  //      · ,n 回名称；列表前 5 项名字经快照 names 断言
  await key('h')
  await waitUntil(async () => (await snapOf())?.cwd === FIX, 5000, 200)
  await key(',')
  await key('s')
  const sSort = await snapOf()
  await key(',')
  await key('d')
  const sSortD = await snapOf()
  await key(',')
  await key('d')
  await key(',')
  await key('n')
  const sSortN = await snapOf()
  check(
    'sort-toggle',
    sSort?.sort === 'size+d' &&
      (sSort?.names as string[] | undefined)?.[2] === 'img.png' &&
      (sSort?.names as string[] | undefined)?.[3] === 'a.txt' &&
      sSortD?.sort === 'size' &&
      (sSortD?.names as string[] | undefined)?.[0] === 'img.png' &&
      sSortN?.sort === 'name+d' &&
      (sSortN?.names as string[] | undefined)?.[0] === 'a-dir',
    JSON.stringify({
      sSort: sSort?.sort,
      sSortNames: sSort?.names,
      sSortD: sSortD?.sort,
      sSortDNames: sSortD?.names,
      sSortN: sSortN?.sort,
      sSortNNames: sSortN?.names
    })
  )

  // 11f) 书签与历史：m k 设书签（当前 FIX）· 进 a-dir · ' k 跳回 · H/L 前后
  await key('m')
  await key('k')
  const sBm = await snapOf()
  await key('Home')
  await key('Enter')
  await waitUntil(async () => (await snapOf())?.cwd === join(FIX, 'a-dir'), 5000, 200)
  await key("'")
  await key('k')
  await waitUntil(async () => (await snapOf())?.cwd === FIX, 5000, 200)
  const sJump = await snapOf()
  await key('H')
  await waitUntil(async () => (await snapOf())?.cwd === join(FIX, 'a-dir'), 5000, 200)
  const sBmBack = await snapOf()
  await key('L')
  await waitUntil(async () => (await snapOf())?.cwd === FIX, 5000, 200)
  const sFwd = await snapOf()
  check(
    'bookmarks-history',
    /书签/.test(String(sBm?.msg ?? '')) &&
      sBm?.cwd === FIX &&
      sJump?.cwd === FIX &&
      sBmBack?.cwd === join(FIX, 'a-dir') &&
      sFwd?.cwd === FIX,
    JSON.stringify({ bmMsg: sBm?.msg, jump: sJump?.cwd, back: sBmBack?.cwd, fwd: sFwd?.cwd })
  )

  // 11g) 递归查找：s 输入关键词 → 结果视图（相对路径 + 命中数）→ Enter 跳
  //      父目录并选中
  await key('s')
  await type('inner')
  await key('Enter')
  const sFind = await waitUntil(async () => (await snapOf())?.view === 'find', 5000, 200).then(async () =>
    snapOf()
  )
  await key('Enter')
  const sFindNav = await waitUntil(async () => (await snapOf())?.cwd === join(FIX, 'a-dir'), 5000, 200).then(
    async () => snapOf()
  )
  check(
    'find-nav',
    !!sFind &&
      sFind.view === 'find' &&
      sFind.findQ === 'inner' &&
      sFind.sel === 'a-dir/inner.txt' &&
      Number(sFind.count) === 1 &&
      sFindNav?.cwd === join(FIX, 'a-dir') &&
      sFindNav?.sel === 'inner.txt',
    JSON.stringify({
      find: sFind?.findQ,
      sel: sFind?.sel,
      count: sFind?.count,
      nav: sFindNav?.cwd,
      navSel: sFindNav?.sel
    })
  )

  // 12) fs gate（已授权态）的路径防御：相对路径/超限写入拒绝，正常读放行
  const relPath = await pluginFsCall(fsDeps, 'files', 'list', ['tmp/rel'])
  const okList = await pluginFsCall(fsDeps, 'files', 'list', [FIX])
  const tooLarge = await pluginFsCall(fsDeps, 'files', 'write', [join(FIX, 'big.txt'), 'x'.repeat(1_000_001)])
  const okMkdir = await pluginFsCall(fsDeps, 'files', 'mkdir', [join(FIX, 'a-dir', 'made-by-gate')])
  const tooLargeErr = tooLarge.ok === false ? tooLarge.error : String(tooLarge.value)
  check(
    'fs-gate-guarded',
    relPath.ok === false &&
      okList.ok === true &&
      tooLarge.ok === false &&
      tooLargeErr.includes('too large') &&
      okMkdir.ok === true &&
      existsSync(join(FIX, 'a-dir', 'made-by-gate')),
    JSON.stringify({ relPath: relPath.ok, okList: okList.ok, tooLargeErr })
  )

  // 12b) 新原语的防御面：copy 拒绝「目标在源内部」· find 空关键词与相对根
  //      拒绝 · find 正常命中（相对路径）
  const cycCopy = await pluginFsCall(fsDeps, 'files', 'copy', [FIX, join(FIX, 'a-dir'), false])
  const badFind = await pluginFsCall(fsDeps, 'files', 'find', [FIX, ''])
  const relFind = await pluginFsCall(fsDeps, 'files', 'find', ['relative/root', 'x'])
  const okFind = await pluginFsCall(fsDeps, 'files', 'find', [FIX, 'inner'])
  const okFindItems = okFind.ok ? ((okFind.value as { items?: Array<{ rel: string }> }).items ?? []) : []
  check(
    'fs-newops-guarded',
    cycCopy.ok === false &&
      String(cycCopy.error).includes('inside') &&
      badFind.ok === false &&
      String(badFind.error).includes('bad pattern') &&
      relFind.ok === false &&
      okFind.ok === true &&
      okFindItems.some((it) => it.rel === 'a-dir/inner.txt'),
    JSON.stringify({
      cyc: cycCopy.ok ? null : cycCopy.error,
      badFind: badFind.ok ? null : badFind.error,
      relFind: relFind.ok,
      found: okFindItems.length
    })
  )

  const dangling = join(FIX, 'dangling')
  const originalFile = join(FIX, 'a.txt')
  symlinkSync(join(FIX, 'missing'), dangling)
  const refusedRename = await pluginFsCall(fsDeps, 'files', 'rename', [originalFile, dangling])
  const refusedMove = await pluginFsCall(fsDeps, 'files', 'move', [originalFile, dangling, false])
  const refusedCreate = await pluginFsCall(fsDeps, 'files', 'create', [dangling])
  check(
    'keep-dangling-link',
    !refusedRename.ok &&
      !refusedMove.ok &&
      !refusedCreate.ok &&
      lstatSync(dangling).isSymbolicLink() &&
      existsSync(originalFile) &&
      !existsSync(dangling)
  )

  if ((await snapOf())?.cwd === join(FIX, 'a-dir')) {
    await key('h')
    await key('s')
    await type('inner')
    await key('Enter')
    if (await waitUntil(async () => (await snapOf())?.sel === 'a-dir/inner.txt', 3000)) {
      await key('F2')
      await type('nested.txt')
      await key('Enter')
    }
    check(
      'rename-search-parent',
      existsSync(join(FIX, 'a-dir', 'nested.txt')) && !existsSync(join(FIX, 'nested.txt'))
    )
  } else check('rename-search-parent', false)

  // 同名用户插件不能复用已批准给内置副本的权限。
  const overrideDir = join(FILES_E2E_UD, 'plugins', 'files')
  mkdirSync(overrideDir, { recursive: true })
  writeFileSync(
    join(overrideDir, 'manifest.json'),
    JSON.stringify({
      id: 'files',
      name: filesInfo?.name,
      entry: 'main.js',
      permissions: { fs: ['write', 'read'] }
    })
  )
  writeFileSync(join(overrideDir, 'main.js'), '// fixture')
  plugins.refresh()
  const override = plugins.list().find((p) => p.id === 'files')
  check(
    'permission-source',
    !!override?.builtin &&
      override.requestId === filesInfo?.requestId &&
      plugins.diagnostics().some((e) => e.reason === 'duplicate' && e.source === 'files')
  )

  // 13) 禁用态：plugin-state.json 置禁用后 gate 拒绝（帧拆除由渲染层常规链路
  //     处理，这里收口权限面——禁用插件无任何文件访问）
  pluginState.setDisabled('files', true)
  const disabledCall = await pluginFsCall(fsDeps, 'files', 'list', [FIX])
  pluginState.setDisabled('files', false)
  check(
    'fs-gate-disabled',
    disabledCall.ok === false && String(disabledCall.error).includes('not active'),
    JSON.stringify(disabledCall)
  )

  // 收尾快照与退出
  const img = await win.webContents.capturePage()
  writeFileSync(join(outDir, 'files-panel.png'), img.toPNG())
  const allOk = !results.some((r) => r.startsWith('FAIL:'))
  console.log('E2E_FILES_RESULT ' + JSON.stringify({ ok: allOk, results }))
  if (argvHas('--e2e-quit')) {
    await backend.dispose()
    app.exit(allOk ? 0 : 1)
  }
}
