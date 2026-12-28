import { releaseRoundedScroll } from './viewportScroll'
import { activeDialog } from '../commands/useShortcuts'
import { skipEmptySelectionRefresh } from './selectionRefresh'
import { tr } from '../../../shared/i18n'
import { Unicode11Addon } from '@xterm/addon-unicode11'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { softwareRenderer, watchGpuDemand, watchSoftwareActivity } from './gpuDemand'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { api, type ThemeDef } from '../app/api'
import { quotePaths, resolveDropPaths } from './dropPaths'
import { resolveFontStack } from './fonts'
import { keyboard } from './keyboard'
import { isFileLink } from '../../../shared/fileLink'
import { fileLinkProvider } from './fileLinks'
import { decodeOsc52 } from './osc52'

interface Props {
  termId: string
  layoutSize: string
  fontFamily: string
  fontSize: number
  // 创建实例时的生效配色方案（决定初始调色板，已与内建合并成完整 22 键）；
  // 运行中切换由 App 的全局主题 effect 统一下发，这里不订阅
  scheme: ThemeDef
  // GPU 渲染开关（设置页「渲染」节）：开=尝试 WebGL 渲染器，失败/上下文丢失
  // 自动回退 DOM 渲染器；关=DOM。变化即时生效，不重建终端实例
  gpu: boolean
  gpuOnDemand: boolean
  // OSC 52 剪贴板开关（设置页「剪贴板」节）：关=忽略终端程序发出的写剪贴板
  // 序列。变化即时生效（handler fire 时经 ref 读），不重建终端实例
  osc52: boolean
  // 回滚行数上限（settings.scrollbackLines，默认 2000）：建实例时作 xterm
  // scrollback 初值，变化即时热应用（xterm 支持运行期改：调大无损、调小裁剪
  // 既有历史）。tmux 侧容量由主进程另路下发，两侧同值
  scrollback: number
  onTitle: (title: string) => void
  onTerminal: (id: string, t: Terminal | null) => void
  // fit 后的实测尺寸（termId, cols, rows, 容器像素宽高）：PaneLayout 用它估算
  // cell 尺寸做布局换算与 window 总尺寸上报。pane 几何的权威在 tmux server，
  // TermView 自身不再向 tmux 上报 resize
  onMetrics: (id: string, cols: number, rows: number, cw: number, ch: number) => void
  // 右键菜单由 App 统一渲染（自绘浮层），这里只上报光标坐标
  onContextMenu: (x: number, y: number) => void
  // 键盘输入上交 App 路由：所属组开启广播时 App 会把同一段输入发往全组
  //（渲染层持有权威的标签/分组实时态，比主进程 debounce 后的 sync 快照可靠）
  onInput: (data: string) => void
  onFileLink: (id: string, text: string) => void
  onPasteText: (id: string, text: string) => void
}

interface Thumb {
  top: number
  height: number
}

// xterm 5.5 将 Alt+方向映射成 Ctrl+方向，TUI 无法区分两者。保留修饰符，
// 其余补齐 Linux 下 Ctrl 的控制字符别名和标点，按实际字符而非美式物理键位匹配。
const altArrows: Record<string, string> = { ArrowUp: 'A', ArrowDown: 'B', ArrowRight: 'C', ArrowLeft: 'D' }
function terminalKey(ev: KeyboardEvent): string | undefined {
  if (ev.metaKey) return
  if (ev.altKey) {
    if (ev.shiftKey || ev.ctrlKey) return
    if (ev.key === 'Tab') return '\x1b\t'
    if (Object.hasOwn(altArrows, ev.key)) return '\x1b[1;3' + altArrows[ev.key]
    return
  }
  if (!ev.ctrlKey || ev.key.length !== 1) return
  switch (ev.key) {
    case '2': case '`': case ' ': case '@': return '\x00'
    case '{': return '\x1b'
    case '|': return '\x1c'
    case '}': return '\x1d'
    case '^': case '~': return '\x1e'
    case '/': case '_': return '\x1f' // readline undo
    case '?': return '\x7f'
  }
  if (/^[19;'.:"<>!#$%&*()]$/.test(ev.key)) return ev.key
}

export function TermView({ termId, layoutSize, fontFamily, fontSize, scheme, gpu, gpuOnDemand, osc52, scrollback, onTitle, onTerminal, onMetrics, onContextMenu, onInput, onFileLink, onPasteText }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const thumbEl = useRef<HTMLDivElement>(null)
  const thumbGeometry = useRef<Thumb | null>(null)
  const rafRef = useRef(0)
  // 滚动竞态自愈的「用户动作」打点（挂载 effect 内赋值实现）：拖滑块属于用户
  // 滚动意图，dragThumb 定义在 effect 外，经 ref 转发时间戳调用
  const userScrollRef = useRef<() => void>(() => {})
  const titleRef = useRef(onTitle)
  titleRef.current = onTitle
  // customKeyEventHandler 挂在 mount-once 的 effect 里，回调经 ref 拿最新闭包
  // onMetrics 同理：PaneLayout 的 cell 估算要拿到最新回调
  const metricsRef = useRef(onMetrics)
  metricsRef.current = onMetrics
  // onData 同理：广播路由依赖 App 的实时分组态，必须每次按键都拿到最新闭包
  const inputRef = useRef(onInput)
  inputRef.current = onInput
  // OSC 52 开关：parser handler 在 mount-once 的 effect 里注册，fire 时经 ref 读
  const osc52Ref = useRef(osc52)
  osc52Ref.current = osc52
  // 设置是异步加载的：建实例时用最新值，晚到的变化由下面的 effect 补齐
  const latest = useRef({ fontFamily, fontSize, scrollback })
  latest.current = { fontFamily, fontSize, scrollback }

  const appTracksMouse = (e: { shiftKey: boolean }) =>
    !e.shiftKey && !!termRef.current && termRef.current.modes.mouseTrackingMode !== 'none'

  // 浮层滚动条：原生滚动条在 Linux/Chromium 下不能自定义外观（自绘样式不渲染），
  // 故隐藏原生滚动条，按 xterm 视口的 DOM 滚动几何自绘细圆角滑块（见 index.css）。
  // 用 DOM 滚动量而不是 buffer 行号：滚轮/拖拽/程序滚动都会更新它，且必然触发 scroll 事件
  const [away, setAway] = useState(false)
  const visibleRef = useRef(!!layoutSize)
  visibleRef.current = !!layoutSize
  const syncScrollbar = useCallback(() => {
    if (!visibleRef.current || rafRef.current) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = 0
      const vp = viewportRef.current
      const el = ref.current
      const slider = thumbEl.current
      if (!vp || !el || !slider || !visibleRef.current) return
      const track = el.clientHeight
      const viewportHeight = vp.clientHeight
      const total = vp.scrollHeight
      const range = total - viewportHeight
      const offset = vp.scrollTop
      setAway(track > 0 && range - offset > 3 && termRef.current?.buffer.active.type === 'normal')
      const prev = thumbGeometry.current
      if (!track || range < 2) {
        if (prev) slider.hidden = true
        thumbGeometry.current = null
        return
      }
      // Keep pointer capture on the same node. Scrolling changes position on
      // every frame, but changes height only on resize or new scrollback.
      const height = Math.min(track, Math.max(20, Math.round(viewportHeight * track / total)))
      const top = Math.round(offset / range * (track - height))
      if (!prev) slider.hidden = false
      if (prev?.height !== height) slider.style.height = height + 'px'
      if (prev?.top !== top) slider.style.transform = 'translateY(' + top + 'px)'
      if (prev?.height !== height || prev.top !== top) thumbGeometry.current = { top, height }
    })
  }, [])

  // 隐藏标签（display:none）尺寸为 0，FitAddon 会算出最小 2×1，所以只在容器
  // 真实可见时才 fit。pane 几何的权威在 tmux server（%layout-change →
  // term:panes 推送），这里只做像素适配并把实测尺寸上报给 PaneLayout 换算
  const fitIfVisible = useCallback(() => {
    const el = ref.current
    const term = termRef.current
    const fit = fitRef.current
    if (!visibleRef.current || !el || !term || !fit) return
    if (el.clientWidth > 0 && el.clientHeight > 0) {
      try {
        fit.fit()
        metricsRef.current(termId, term.cols, term.rows, el.clientWidth, el.clientHeight)
      } catch {
        // 尺寸无效时忽略
      }
    }
    syncScrollbar()
  }, [syncScrollbar, termId])

  // 拖动滑块：指针位移映射为视口 scrollTop（与拖动原生滚动条等价，xterm 会同步 buffer）
  const dragThumb = (e: React.PointerEvent<HTMLDivElement>) => {
    const vp = viewportRef.current
    const el = ref.current
    const thumb = thumbGeometry.current
    if (!vp || !el || !thumb) return
    // 拖滑块是用户滚动意图：打时间戳（自愈判定据此区分用户滚动与竞态跳变）
    userScrollRef.current()
    if (termRef.current) releaseRoundedScroll(termRef.current, vp)
    e.preventDefault()
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const travel = el.clientHeight - thumb.height
    const maxScroll = vp.scrollHeight - vp.clientHeight
    const startY = e.clientY
    const startTop = vp.scrollTop
    const onMove = (ev: PointerEvent) => {
      if (travel <= 0 || maxScroll <= 0) return
      const next = startTop + ((ev.clientY - startY) / travel) * maxScroll
      vp.scrollTop = Math.max(0, Math.min(maxScroll, next))
      syncScrollbar()
    }
    const stop = () => {
      handle.removeEventListener('lostpointercapture', stop)
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', stop)
      handle.removeEventListener('pointercancel', stop)
    }
    handle.addEventListener('lostpointercapture', stop)
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', stop)
    handle.addEventListener('pointercancel', stop)
  }

  useLayoutEffect(() => {
    // OSC 8 exposes the target URI, even when the label is just a title.
    // Apps tracking the mouse own clicks unless Shift is held.
    const activateLink = (e: MouseEvent, text: string) => {
      if (e.button !== 0 || appTracksMouse(e)) return
      if (/^https?:\/\//i.test(text)) api.openExternal(text)
      else if (!term.hasSelection() && isFileLink(text)) onFileLink(termId, text)
    }
    const term = new Terminal({
      fontFamily: resolveFontStack(latest.current.fontFamily),
      fontSize: latest.current.fontSize,
      cursorBlink: true,
      scrollback: latest.current.scrollback,
      // 搜索高亮（addon-search 装饰）依赖提案期 API（registerDecoration），必须
      // 显式开启；xterm 实例只在自研代码内使用（插件永不接触），无暴露面
      allowProposedApi: true,
      linkHandler: { activate: activateLink, allowNonHttpProtocols: true },
      theme: scheme.terminal
    })
    const fit = new FitAddon()
    term.loadAddon(new Unicode11Addon())
    term.unicode.activeVersion = '11'
    term.loadAddon(fit)
    const container = ref.current!
    term.open(container)
    const restoreSelectionRefresh = skipEmptySelectionRefresh(term)
    termRef.current = term
    fitRef.current = fit
    fitIfVisible()

    // ── xterm 5.5 Viewport 滚动竞态自愈（上游缺陷的本地恢复）──
    // 现象：跑「进出 alternate screen」的程序时视口行为异常，用户报告的是「滚动
    // 条在程序刷新页面时自己跳到上方、不再保持在最下方」。根因是 alt screen 的
    // 进出会让视口 scrollArea 高度在「全量回滚」与「仅视口高」间切换，浏览器把
    // scrollTop clamp 到 0 并异步排队 scroll 事件，而 xterm 对这些事件的解读会
    // 产生两个症状：
    //   跳顶：事件迟至于 1049l 切回 normal 之后派发，_handleScroll 把 scrollTop=0
    //     反算成行号 0 写进 normal 的 ydisp——视口钉死顶部，新输出只推进 ybase
    //     不再跟随（约 50%/轮，仅 h 与 l 分属两个解析帧的快速进出触发，慢速无害）
    //   拉底：事件在 alt 期间派发时位移为 0，但 BufferService.scrollLines 的
    //     「disp+ydisp>=ybase 即清 isUserScrolling」在 alt（ybase=0）上恒命中，
    //     跟随锁被跨 buffer 清掉——切回 normal 后输出推进把正在看历史的视口
    //     一步步拽向底部（与进出速度无关）
    // 恢复策略：onWriteParsed 与视口 scroll 事件两个采样点识别特征并回位——
    //   跳顶：normal + 见过 alt + 无近期用户滚动 + baseY>0 + 视口行归零 + 已知
    //     位置非 0 → 进 alt 前贴底回当前底部，在看历史回原行
    //   拉底：进 alt 前在看历史（prevY<prevBase）+ 视口行被推离原位 → scrollToLine
    //     回原行（负向 scrollLines 顺带把跟随锁重新置位）
    // scroll 监听晚于 xterm 自身监听器执行（注册顺序），多数场合 slam 发生的
    // 当刻即可当场恢复，用户视觉无感。
    // 用户意图窗口（250ms）：滚轮/拖滑块/翻页键之后的 scroll 事件视为用户操作，
    // 据此刷新已知位置并撤销危险标记——用户真的滚到顶/滚到底时不误拉回。窗口
    // 外的 scroll 事件（xterm 程序化赋值、竞态 clamp）不触碰证据。已知取舍：
    // 用户滚动与 slam 在 250ms 内同现时 slam 可能被误计为用户动作而不恢复——
    // 等价于无此补丁的原始行为，不会更糟
    let lastUserScroll = 0
    let altSeen = false
    let prevY = -1
    let prevBase = -1
    const USER_SCROLL_WINDOW = 250
    const userAction = () => {
      lastUserScroll = performance.now()
    }
    const userRecent = () => performance.now() - lastUserScroll < USER_SCROLL_WINDOW
    const noteScroll = () => {
      if (!userRecent()) return
      altSeen = false
      const b = term.buffer.active
      if (b.type === 'normal') {
        prevY = b.viewportY
        prevBase = b.baseY
      }
    }
    const checkSlam = () => {
      const b = term.buffer.active
      if (b.type !== 'normal') return
      if (altSeen && !userRecent() && prevY > 0) {
        if (b.viewportY === 0 && b.baseY > 0) {
          // 症状一（跳顶）：迟到的 clamp scroll 事件在切回 normal 后被解读，
          // ydisp 被砸到 0。恢复：进 alt 前贴底 → 回当前底部（输出可能已推进）；
          // 在看历史 → 回原行（scrollToLine 走负向 scrollLines，顺带重置跟随锁）
          if (prevY === prevBase) term.scrollToBottom()
          else term.scrollToLine(prevY)
          altSeen = false
          prevY = term.buffer.active.viewportY
          prevBase = term.buffer.active.baseY
          return
        }
        if (prevY < prevBase && b.viewportY > prevY) {
          // 症状二（拉底）：alt 期间 scrollTop 被 clamp 到 0 产生的 scroll 事件
          // 在 alt buffer 上解读时位移为 0，但 BufferService.scrollLines 对
          // 「disp+ydisp>=ybase」会清 isUserScrolling——alt 的 ybase=0，任何 0
          // 位移都命中，跟随锁被跨 buffer 清掉；切回 normal 后输出推进把视口
          // 逐步推离用户位置（scroll() 只在锁住时不跟随）。恢复：回原行，负向
          // scrollLines 同时把锁重新置位
          term.scrollToLine(prevY)
          altSeen = false
          prevY = term.buffer.active.viewportY
          prevBase = term.buffer.active.baseY
          return
        }
      }
      prevY = b.viewportY
      prevBase = b.baseY
    }
    userScrollRef.current = userAction

    term.onTitleChange((t) => titleRef.current(t))
    // tmux 已直接向 PTY 回答标准 DSR 和主/次 DA。Control Mode 还会把查询
    // 原样交给 xterm，再回答一次会把多余的转义序列留在 readline/TUI 输入里。
    term.parser.registerCsiHandler({ final: 'n' }, ([p]) => p === 5 || p === 6)
    term.parser.registerCsiHandler({ final: 'c' }, ([p]) => p === 0)
    term.parser.registerCsiHandler({ prefix: '>', final: 'c' }, ([p]) => p === 0)
    // 传统 CSI M 鼠标报告走 onBinary。每个字符表示一个字节，不能再做 UTF-8 编码。
    term.onBinary((d) => api.write(termId, Uint8Array.from(d, (c) => c.charCodeAt(0))))
    term.onData((d) => {
      // 鼠标坐标、焦点通知及 xterm 的颜色/模式查询应答只属于发起的 pane。
      if (
        (term.modes.mouseTrackingMode !== 'none' && /^\x1b\[<\d+;\d+;\d+[Mm]$/.test(d)) ||
        (term.modes.sendFocusMode && /^\x1b\[[IO]$/.test(d)) ||
        /^\x1b(?:\](?:4|10|11|12);|\[\?\d+;\d+R$|\[\??\d+;\d+\$y$)/.test(d)
      ) {
        api.write(termId, d)
        return
      }
      inputRef.current(d)
    })
    // 应用快捷键已在窗口捕获阶段处理，这里只处理终端序列与输入法。
    const protocolKey = keyboard(term, (reply) => api.write(termId, reply))
    term.attachCustomKeyEventHandler((ev) => {
      if (protocolKey(ev)) return false
      if (ev.type !== 'keydown' || ev.isComposing || ev.keyCode === 229) return true
      const data = terminalKey(ev)
      if (data !== undefined) {
        ev.preventDefault()
        ev.stopPropagation()
        term.input(data, true)
        return false
      }
      // 翻页/定位键族可能触发 xterm 键位表的视口滚动（Shift+PageUp/PageDown 等）：
      // 先打用户动作点（自愈判定的用户意图信号），不影响后续键位评估
      if (ev.key === 'PageUp' || ev.key === 'PageDown' || ev.key === 'Home' || ev.key === 'End') {
        userAction()
      }
      // 无修饰可打印字符让出 keydown 通道（xterm 键位评估照常，只是不在此刻
      // 发送/取消）：xterm 5.5 在 keydown 即把 ev.key 发给 PTY 并 cancel，
      // 这对 IME 提交是双重破坏——fcitx 中文标点（无预编辑直接提交，实测
      // GTK 异步路径）的 keydown 只带原键（key='.'），真正的提交字符 '。'
      // 由其后的 keypress(charCode=12290) 或 keydown(Process/229)+input 的
      // CompositionHelper value 差量携带，keyDown 抢发 ASCII 还 preventDefault
      // 把这两条通路全掐断。让出后：英文与中文标点由 xterm keypress 路径发送，
      // 词组/汉字等多字符提交由 229 通路差量发送，行为归一到 xterm 原生分发。
      // Ctrl/Alt/Meta 组合键仍走原路径（键位表语义，如 ^C=SIGINT）；
      // composition 进行中（isComposing）的键交给 CompositionHelper；命名键
      //（Enter/Tab/Backspace/方向键，key 非单字符）与控制字符（<32）不让位
      if (
        !ev.ctrlKey &&
        !ev.altKey &&
        !ev.metaKey &&
        !ev.isComposing &&
        ev.key.length === 1 &&
        ev.key.charCodeAt(0) >= 32
      ) {
        return false
      }
      return true
    })
    // 滚动条跟随：新输出撑出 scrollback / 尺寸变化；滚动本身由视口 scroll 事件捕获。
    // 解析回调同时驱动自愈采样：alt 出现置危险标记，normal 下跑 slam 判定
    term.onWriteParsed(() => {
      if (term.buffer.active.type === 'alternate') altSeen = true
      else checkSlam()
      syncScrollbar()
    })
    term.onResize(syncScrollbar)
    const viewport = term.element?.querySelector<HTMLDivElement>('.xterm-viewport') ?? null
    viewportRef.current = viewport
    // 自愈第二采样点与滑块跟随共用监听器（清理成对移除）；xterm 自身的 scroll
    // 监听先注册先执行，回调里读到的 ydisp 已是本次事件作用后的终值
    const onViewportScroll = () => {
      noteScroll()
      checkSlam()
      syncScrollbar()
    }
    viewport?.addEventListener('scroll', onViewportScroll, { passive: true })
    // 滚轮 = 用户滚动意图（自愈判定的时间戳信号）
    const onWheel = (e: WheelEvent) => {
      userAction()
      if (e.deltaY && !e.ctrlKey && viewport) releaseRoundedScroll(term, viewport)
    }
    container.addEventListener('wheel', onWheel, { passive: true, capture: true })
    // 输出由 App 单点分发；这里注册实例本身
    onTerminal(termId, term)
    // URL 检测（纯文本里的 http/https 链接）：自定义 handler 直达主进程白名单
    // ——addon 默认 handler 走 window.open，被 setWindowOpenHandler deny 后
    // 返回 null 再赋 location 会 throw。与终端同生命周期（term.dispose 释放）
    term.loadAddon(new WebLinksAddon(activateLink))
    term.registerLinkProvider(fileLinkProvider(() => term.buffer.active, activateLink))
    // OSC 52：终端程序请求写系统剪贴板（ssh 远端复制的主通路）。%output 是
    // pane 原始字节流的解析前抽头，序列原样到达这里的 xterm parser——tmux
    // 控制模式客户端从不转发 OSC 52，也不需要它转发。xterm 5.5 内核对 52 无
    // 内置 handler，这里注册即唯一持有者；payload 为 "Pc;Pd"（选择符;base64）。
    term.parser.registerOscHandler(52, (data) => {
      if (!osc52Ref.current) return true
      const text = decodeOsc52(data)
      if (text) api.writeClipboard(text)
      return true
    })

    const ro = new ResizeObserver(() => fitIfVisible())
    ro.observe(container)
    if (!activeDialog()) term.focus()

    return () => {
      ro.disconnect()
      viewport?.removeEventListener('scroll', onViewportScroll)
      container.removeEventListener('wheel', onWheel, true)
      viewportRef.current = null
      cancelAnimationFrame(rafRef.current)
      rafRef.current = 0
      onTerminal(termId, null)
      termRef.current = null
      fitRef.current = null
      restoreSelectionRefresh()
      term.dispose()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [termId])

  // Wayland 遮挡或缩放时 ResizeObserver 可能推迟到下一帧，分屏布局落定就主动校准。
  useEffect(() => {
    if (layoutSize) fitIfVisible()
  }, [layoutSize, fitIfVisible])

  // 字体/字号变化即时应用到已开终端；容器尺寸不变，ResizeObserver 不会触发，需显式 refit
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    const stack = resolveFontStack(fontFamily)
    if (term.options.fontFamily === stack && term.options.fontSize === fontSize) return
    if (term.options.fontFamily !== stack) term.options.fontFamily = stack
    if (term.options.fontSize !== fontSize) term.options.fontSize = fontSize
    fitIfVisible()
  }, [termId, fontFamily, fontSize, fitIfVisible])

  // 回滚行数变化即时应用：xterm 运行期改 scrollback 会触发缓冲重算（调大无损、
  // 调小按新上限裁剪既有历史）；无需 refit——视口行数不随它变化
  useEffect(() => {
    const term = termRef.current
    if (!term) return
    if (term.options.scrollback !== scrollback) term.options.scrollback = scrollback
  }, [termId, scrollback])

  const promptLabel = tr('终端输入')
  useEffect(() => {
    termRef.current?.textarea?.setAttribute('aria-label', promptLabel)
  }, [termId, promptLabel])

  // Monitor only visible panes until they need a GPU. A cached renderer can
  // stay warm when hidden, but hidden output must never allocate one.
  const [accelerated, setAccelerated] = useState<string>()
  const visible = !!layoutSize
  const [software, setSoftware] = useState(false)
  const useGl = gpu && (!gpuOnDemand || accelerated === termId)
  useEffect(() => {
    const term = termRef.current
    if (!gpu || !gpuOnDemand || (software && !visible)) {
      setAccelerated(undefined)
      return
    }
    if (!term || !visible) return
    if (!useGl) return watchGpuDemand(term, () => setAccelerated(termId), software)
    if (software) return watchSoftwareActivity(term, () => setAccelerated(undefined))
  }, [termId, gpu, gpuOnDemand, visible, useGl, software])

  // The terminal accepts input before the optional GPU renderer loads.
  // xterm disposes the addon on teardown. On eviction, release its drawing
  // buffer immediately rather than waiting for a whole renderer GC cycle.
  useEffect(() => {
    const term = termRef.current
    if (!term || !useGl) return
    let cancelled = false
    let release: (() => void) | undefined
    const load = () => import('@xterm/addon-webgl').then(({ WebglAddon }) => {
      if (cancelled || termRef.current !== term) return
      const addon = new WebglAddon()
      addon.onContextLoss(() => addon.dispose())
      try {
        term.loadAddon(addon)
        const canvas = term.element?.querySelector<HTMLCanvasElement>('canvas:not(.xterm-link-layer)')
        const gl = canvas?.getContext('webgl2')
        if (gl) setSoftware(softwareRenderer(gl))
        release = () => {
          addon.dispose()
          if (gl && !gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext()
        }
      } catch {
        // Construction can leave the link layer attached if WebGL is blocked.
        addon.dispose()
        term.element?.querySelectorAll('canvas').forEach((c) => c.remove())
      }
    }).catch((error) => console.warn('[term] WebGL unavailable', error))
    // In eager mode the first GL setup can monopolize the renderer before
    // the prompt is painted. Allow a complete frame before loading the addon.
    let frame = 0
    if (gpuOnDemand) void load()
    else frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => void load())
    })
    return () => {
      cancelled = true
      cancelAnimationFrame(frame)
      release?.()
    }
  }, [termId, useGl, gpuOnDemand])

  return (
    // 显隐由外层 .pane-box / .tab-view 的 display 控制（分屏后「标签可见」与
    // 「pane 布局」是两个维度，TermView 不再自管 display）
    <div
      className="term-pane"
      // Chromium 在 mouseup 后粘贴 PRIMARY，仅取消 auxclick 仍会泄漏选区。
      // mouseup 必须继续冒泡，让 xterm 发出释放报告。Shift 强制本地操作。
      onMouseUpCapture={(e) => {
        if (e.button === 1 && appTracksMouse(e)) e.preventDefault()
      }}
      onAuxClickCapture={(e) => {
        if (e.button === 1 && appTracksMouse(e)) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      onContextMenuCapture={(e) => {
        if (appTracksMouse(e)) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        onContextMenu(e.clientX, e.clientY)
      }}
      // 文件管理器拖文件进终端 → 单引号引用的绝对路径插入命令行（GNOME
      // Terminal 同款）。dragover 只对 Files 拖拽 preventDefault（HTML5 语义
      // 里这是「本元素可作落点」的声明，标签重排拖拽 types 不含 Files 不受
      // 影响）；drop 无条件 preventDefault——dragover 放行后 Chromium 对文件
      // drop 的默认动作是把整个窗口导航到 file:// 预览，必须拦下
      onPasteCapture={(e) => {
        e.preventDefault()
        e.stopPropagation()
        onPasteText(termId, e.clipboardData.getData('text/plain'))
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.dataTransfer.dropEffect = 'copy'
        }
      }}
      onDrop={(e) => {
        e.preventDefault()
        const files = e.dataTransfer?.files
        if (!files || files.length === 0) return
        const text = quotePaths(resolveDropPaths([...files]))
        if (!text) return
        onPasteText(termId, text)
        termRef.current?.focus()
      }}
    >
      <div className="term-mount" ref={ref} />
      {away && <button className="term-bottom" title={tr('回到底部')} onClick={() => {
        userScrollRef.current()
        termRef.current?.scrollToBottom()
        termRef.current?.focus()
      }}>{tr('↓ 回到底部')}</button>}
      <div className="term-scrollbar">
        <div ref={thumbEl} hidden className="term-scrollbar-thumb" onPointerDown={dragThumb} />
      </div>
    </div>
  )
}
