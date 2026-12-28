import type { Terminal } from '@xterm/xterm'
import { api, type Profile, type TabGroup, type TermInfo } from '../../../src/renderer/src/app/api'
import { quotePath, setDropPathOverride } from '../../../src/renderer/src/terminal/dropPaths'

interface E2EState {
  created: number
  latencies: number[]
  tabReady: number[]
  errors: string[]
  done: boolean
  activeId: string
}

interface E2ECtx {
  getProfiles: () => Profile[]
  createTab: () => Promise<unknown>
  terms: { current: Map<string, Terminal> }
  // 会话恢复回归（--e2e-session phase2 断言用）
  getTabs: () => TermInfo[]
  getGroups: () => TabGroup[]
  getRenamed: () => string[]
  // 标签「会话已退出」态（--e2e-keep=prune 断言被裁标签的渲染层呈现）
  getExited: () => string[]
  // 组内广播回归（--e2e-input 断言用）：广播中的组 id
  getBroadcast: () => string[]
  // 分组侧栏回归（--e2e-sidebar 断言用）：设置开关实时值
  getSidebarVisible: () => boolean
  // 插件面板（--e2e-files 断言用）：开关动作 + 面板 DOM 快照（帧内状态由主进程
  // 经 WebFrameMain 直接执行 JS 断言，不经渲染层）
  togglePluginPanel(): void
  pluginPanelDom(): { exists: boolean; open: boolean; frames: number }
  // 后台终端回归：走和用户一样的关标签 / 打开列表
  closeTab(id: string): void
  openBackground(): void
}

/**
 * E2E 测试驱动：由主进程通过 executeJavaScript 调用 __e2eStart(n)，
 * 经 React 的 newTab 批量创建标签（真实上屏），并对每个标签做 shell 回显往返测延迟，
 * 结果挂在 window.__e2e 上供主进程轮询。
 */
export function setupE2E(ctx: E2ECtx): void {
  const w = window as unknown as Record<string, unknown>
  const state: E2EState = { created: 0, latencies: [], tabReady: [], errors: [], done: true, activeId: '' }
  w.__e2e = state

  w.__e2eHeld = () => [...ctx.terms.current.values()].some((t) => t.buffer.normal.viewportY < t.buffer.normal.baseY)
  w.__e2eBudgets = () => [...ctx.terms.current.values()].map((t) => t.options.scrollback)
  w.__e2eTabIds = () => ctx.getTabs().map((t) => t.id)
  w.__e2eCloseTab = (index: number) => {
    const t = ctx.getTabs()[index]
    if (t) ctx.closeTab(t.id)
  }
  w.__e2eOpenBackground = () => ctx.openBackground()
  w.__e2eDialog = () => document.querySelector('[data-dialog]')?.getAttribute('data-dialog') ?? ''
  w.__e2eDialogClick = (action: string) => {
    const btn = document.querySelector<HTMLElement>(`[data-dialog] [data-choice="${action}"]`)
    btn?.click()
    return !!btn
  }
  w.__e2eBgRows = () =>
    [...document.querySelectorAll('.bg-row')].map((el) => ({
      title: el.querySelector('.bg-title')?.textContent ?? '',
      command: el.querySelector('.bg-command')?.textContent ?? '',
      cwd: el.querySelector('.bg-cwd:not(.bg-resources)')?.textContent ?? ''
    }))
  w.__e2eBgClick = (index: number, action: string) => {
    const row = document.querySelectorAll('.bg-row')[index]
    const btn = row?.querySelector<HTMLElement>(`[data-choice="${action}"]`)
    btn?.click()
    return !!btn
  }

  w.__e2eStart = (n: number) => {
    void (async () => {
      state.done = false
      state.created = 0
      state.latencies = []
      state.tabReady = []
      state.errors = []
      const profiles: Profile[] = ctx.getProfiles()
      if (!profiles.length) {
        state.errors.push('no profile available')
        state.done = true
        return
      }
      for (let i = 0; i < n; i++) {
        try {
          const requested = performance.now()
          const info = (await ctx.createTab()) as TermInfo | undefined
          if (!info) throw new Error('createTab returned nothing')
          state.activeId = info.id
          state.created++
          const marker = `BM${i}_${Math.random().toString(36).slice(2, 8)}`
          const t0 = performance.now()
          const lat = await new Promise<number>((resolve, reject) => {
            let buf = ''
            const off = api.onData((id, d) => {
              if (id !== info.id) return
              buf = (buf + d).slice(-4096)
              if (buf.includes(marker)) {
                off()
                clearTimeout(timer)
                resolve(performance.now() - t0)
              }
            })
            const timer = setTimeout(() => {
              off()
              reject(new Error('marker timeout'))
            }, 3000)
            // Split the token so echoing the command itself cannot satisfy the probe.
            api.write(info.id, `printf '%s%s\\n' BM ${marker.slice(2)}\r`)
          })
          state.tabReady.push(performance.now() - requested)
          state.latencies.push(lat)
        } catch (e) {
          state.errors.push(String(e))
        }
        await new Promise((r) => void setTimeout(r, 120))
      }
      const last = [...ctx.terms.current.values()].pop()
      last?.focus()
      state.done = true
    })()
  }

  // 压测输出可能超过回滚区。直接核对送到渲染层的每一行，只保留末尾半行。
  w.__e2eWatchLoad = (ids: string[]) => {
    const streams = ids.map(() => ({ rows: 0, errors: 0, tail: '' }))
    const off = api.onData((id, data) => {
      const index = ids.indexOf(id)
      const stream = streams[index]
      if (!stream) return
      const lines = (stream.tail + data).split('\n')
      stream.tail = lines.pop()!
      for (const line of lines) {
        const match = /^LOAD_([01])_(\d{6})_{36}\r?$/.exec(line)
        if (!match) continue
        stream.rows++
        if (Number(match[1]) !== index || Number(match[2]) !== stream.rows) stream.errors++
      }
    })
    w.__e2eFinishLoad = () => {
      off()
      return streams.map(({ rows, errors }) => ({ rows, errors }))
    }
  }

  // 持续输出期间，从 xterm 输入到同一 xterm 解析出回显后的往返延迟。
  w.__e2eLatency = async (id: string, count: number, pause = 50) => {
    const term = ctx.terms.current.get(id)!
    const samples: number[] = []
    for (let i = 0; i < count; i++) {
      const text = 'KEY_' + Math.random().toString(36).slice(2, 10)
      const start = performance.now()
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => { sub.dispose(); reject(Error('按键回显超时')) }, 2500)
        const sub = term.onWriteParsed(() => {
          const b = term.buffer.active
          for (let j = b.baseY + b.cursorY; j >= Math.max(b.baseY, b.baseY + b.cursorY - 4); j--) {
            if (b.getLine(j)?.translateToString(true).includes(text)) {
              samples.push(performance.now() - start)
              clearTimeout(timer)
              sub.dispose()
              resolve()
              return
            }
          }
        })
        term.input('echo ' + text + '\r', true)
      })
      if (pause) await new Promise((r) => void setTimeout(r, pause))
    }
    return samples
  }

  // Activation to focus and the following animation frame. This is not GPU presentation time.
  w.__e2eSwitchTimes = async () => {
    const ids = ctx.getTabs().map((t) => t.id)
    const times = []
    const frame = () => new Promise<void>((resolve) => void requestAnimationFrame(() => resolve()))
    for (let i = 0; i < 42; i++) {
      const idx = i % 2 ? ids.length - 1 : 0
      const t = ctx.terms.current.get(ids[idx])!
      const start = performance.now()
      document.querySelectorAll<HTMLElement>('.tab')[idx].click()
      do {
        await frame()
        if (performance.now() - start > 3000) throw Error('tab focus timeout')
      } while (!t.textarea || t.textarea !== document.activeElement)
      await frame()
      times.push(performance.now() - start)
    }
    return { first: times[0], warm: times.slice(2) }
  }

  w.__e2eReadHistory = (read: boolean) => {
    const term = ctx.terms.current.get(state.activeId)!
    if (read) term.scrollLines(-12)
    else term.scrollToBottom()
  }
  w.__e2eScrollTimes = async () => {
    const term = ctx.terms.current.get(state.activeId)!
    const buffer = term.buffer.active
    if (buffer.baseY < 60) throw Error('missing foreground scrollback')
    const times = []
    for (let i = 0; i < 60; i++) {
      const start = performance.now()
      term.scrollLines(-1)
      await new Promise<void>((resolve) => void requestAnimationFrame(() => resolve()))
      times.push(performance.now() - start)
    }
    if (buffer.viewportY === buffer.baseY) throw Error('scroll did not move')
    term.scrollToBottom()
    return times
  }

  w.__e2eFocus = () => {
    const last = [...ctx.terms.current.values()].pop()
    last?.focus()
    return !!last
  }

  // 对活动终端的 textarea 派发真实 KeyboardEvent（验证 keydown→onData→write→shell 链路）
  const activeTerm = () => [...ctx.terms.current.values()].pop()
  w.__e2eType = (text: string) => {
    const t = activeTerm()
    if (!t?.textarea) return false
    for (const ch of text) {
      const keyCode = ch === ' ' ? 32 : ch.toUpperCase().charCodeAt(0)
      t.textarea.dispatchEvent(
        new KeyboardEvent('keydown', { key: ch, keyCode, which: keyCode, bubbles: true, cancelable: true })
      )
    }
    return true
  }
  w.__e2eEnter = () => {
    const t = activeTerm()
    if (!t?.textarea) return false
    t.textarea.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true })
    )
    return true
  }
  // 设置页开关（主进程 E2E 截图用）：点 × 关闭；打开走下拉菜单（点箭头/＋开菜单 → 点设置项）
  w.__e2eSettings = (open: boolean) => {
    if (!open) {
      const btn = document.querySelector<HTMLButtonElement>('.settings-close')
      btn?.click()
      return !!btn
    }
    const toggle = document.querySelector<HTMLButtonElement>('.newtab-caret') ??
      document.querySelector<HTMLButtonElement>('.newtab-split > .newtab')
    if (!toggle) return false
    toggle.click()
    // 等 React 把菜单渲染出来再点设置项
    return new Promise<boolean>((resolve) => {
      setTimeout(() => {
        const item = document.querySelector<HTMLElement>('.menu-settings')
        item?.click()
        resolve(!!item)
      }, 100)
    })
  }

  // ＋新建菜单状态快照（--e2e-profile-refresh）：open + 各 profile 项（名称/置灰）。
  // 该套件 userData 未设默认终端，＋ 本体即菜单开关，再点一次即关闭
  const newTabState = () => ({
    open: !!document.querySelector('.menu'),
    items: [...document.querySelectorAll<HTMLElement>('.menu .menu-item')].map((el) => ({
      name: el.textContent ?? '',
      disabled: el.classList.contains('disabled'),
    })),
  })
  w.__e2eNewTabState = newTabState

  /** 点 ＋ 切换菜单开/关（真实 onClick；打开会触发 App 的重拉 profile 回调），
      等刷新与重渲染落定后回状态快照 */
  w.__e2eNewTabToggle = () => {
    const toggle =
      document.querySelector<HTMLButtonElement>('.newtab-caret') ??
      document.querySelector<HTMLButtonElement>('.newtab-split > .newtab')
    toggle?.click()
    return new Promise((resolve) => void setTimeout(() => resolve(newTabState()), 250))
  }

  // GUI 层输入兜底：xterm 官方 paste API（onData→IPC→后端→shell→输出→渲染 全链路）。
  // 括号粘贴模式下粘贴的换行不执行，粘贴后补一个真实回车。
  w.__e2ePaste = (text: string) => {
    const t = activeTerm()
    if (!t) return false
    t.paste(text)
    api.write(state.activeId, '\r')
    return true
  }

  w.__e2eTheme = (theme: string) => {
    const btn = [...document.querySelectorAll<HTMLButtonElement>('[data-setting="theme"] button')]
      .find(el => el.dataset.mode === theme)
    if (!btn) return false
    btn.click()
    return true
  }

  // 深浅配色切换（配合 __e2eSettings(true) 使用）：按 data-setting 定位配色下拉，
  // 走 onChange → applySettings → pickScheme → 内联变量/调色板下发全链路
  w.__e2eScheme = (which: 'darkTheme' | 'lightTheme', id: string) => {
    const sel = document.querySelector<HTMLSelectElement>(
      `.settings-panel select[data-setting="${which}"]`
    )
    if (!sel) return false
    sel.value = id
    sel.dispatchEvent(new Event('change', { bubbles: true }))
    return true
  }

  /** 配色生效快照（--e2e-themes 断言用）：dataset 深浅、内联 CSS 变量抽样
      （空串=未覆盖、走级联内建）、各终端调色板抽样（bg/green=方案可声明，
      red=断言「未声明键继承内建」的对照键） */
  w.__e2eSchemeState = () => ({
    dataTheme: document.documentElement.dataset.theme,
    vars: {
      bg: document.documentElement.style.getPropertyValue('--bg'),
      accent: document.documentElement.style.getPropertyValue('--accent'),
      surface: document.documentElement.style.getPropertyValue('--surface'),
    },
    terms: [...ctx.terms.current.entries()].map(([id, t]) => ({
      id,
      bg: t.options.theme?.background ?? null,
      green: t.options.theme?.green ?? null,
      red: t.options.theme?.red ?? null,
    })),
  })

  // 标签右键菜单驱动（--e2e-tab-menu）：对第 tabIndex 个 .tab 派发真实 contextmenu，
  // 等 React 渲染出浮层后按 data-key 点菜单项，走 onContextMenu → ContextMenu action 全链路。
  // action 特例：'move' 点第一个「移入」项（组 id 动态，data-key 前缀匹配）；
  // 'group-head' 点第一个组头（折叠/展开）；'commit-name' 在组头输入框按 Enter 提交；
  // 'rename' 双击标签进内联编辑、以 React 受控方式填新名后 Enter 提交（会话改名态回归用）
  w.__e2eTabMenu = (tabIndex: number, action: string) => {
    if (action === 'group-head') {
      const head = document.querySelector<HTMLElement>('.tabgroup-head')
      head?.click()
      return !!head
    }
    if (action === 'commit-name') {
      const input = document.querySelector<HTMLInputElement>('.tabgroup-head input')
      if (!input) return false
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      return true
    }
    const tab = document.querySelectorAll<HTMLElement>('.tab')[tabIndex]
    if (!tab) return false
    if (action === 'rename') {
      tab.dispatchEvent(
        new MouseEvent('dblclick', { bubbles: true, cancelable: true })
      )
      return new Promise<boolean>((resolve) => {
        setTimeout(() => {
          const input = tab.querySelector<HTMLInputElement>('input')
          if (!input) return resolve(false)
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
          setter?.call(input, '已改名')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          // Enter 与填值隔一个宏任务：让 input 事件的 setDraft 先完成渲染提交，
          // Enter 的提交闭包才能读到新名（同步连发时闭包读的是进编辑时的预填值）
          setTimeout(() => {
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
            resolve(true)
          }, 30)
        }, 150)
      })
    }
    const r = tab.getBoundingClientRect()
    tab.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: Math.round(r.left + 30),
        clientY: Math.round(r.bottom + 4),
      })
    )
    return new Promise<boolean>((resolve) => {
      setTimeout(() => {
        const item =
          action === 'move'
            ? document.querySelector<HTMLElement>('.ctx-item[data-key^="move-"]')
            : document.querySelector<HTMLElement>(`.ctx-item[data-key="${action}"]`)
        item?.click()
        resolve(!!item)
      }, 150)
    })
  }

  // ── 会话恢复回归（--e2e-session phase2）：恢复态快照，主进程轮询断言 ──
  w.__e2eSessionState = () => {
    const tabs = ctx.getTabs()
    const groups = ctx.getGroups()
    const renamed = new Set(ctx.getRenamed())
    const exited = new Set(ctx.getExited())
    return {
      count: tabs.length,
      pinned: tabs.filter((t) => t.pinned).length,
      renamed: tabs.filter((t) => renamed.has(t.id)).length,
      exited: tabs.filter((t) => exited.has(t.id)).length,
      groups: groups.map((g) => ({
        name: g.name,
        color: g.color,
        collapsed: !!g.collapsed,
        members: tabs.filter((t) => t.groupId === g.id).length,
      })),
      titles: tabs.map((t) => t.title),
    }
  }

  // ── 组内广播回归（--e2e-input）：点击第一个组头的广播开关（真实 onClick 链路），
  // 返回点击后按钮是否点亮；getBroadcast 取实时广播组数 ──
  w.__e2eBroadcastToggle = () => {
    const btn = document.querySelector<HTMLButtonElement>('.tabgroup-head .g-broadcast')
    if (!btn) return { ok: false, on: false }
    btn.click()
    return new Promise<{ ok: boolean; on: boolean }>((resolve) => {
      setTimeout(() => resolve({ ok: true, on: btn.className.includes('on') }), 120)
    })
  }

  w.__e2eBroadcastState = () => ({
    groups: ctx.getBroadcast().length,
    // 活跃标签处于广播组时的常驻警示徽标（应为 true）
    badge: !!document.querySelector('.broadcast-badge')
  })

  // ── 分组侧栏回归（--e2e-sidebar）：全部走真实 DOM 事件驱动 ──

  /** 开关侧栏（点击标签栏左缘按钮 / 侧栏头部收起按钮），返回两侧栏可见性 */
  w.__e2eSidebarToggle = (on: boolean) => {
    const btn = on
      ? document.querySelector<HTMLButtonElement>('.tabbar .side-toggle')
      : document.querySelector<HTMLButtonElement>('.sidebar .side-close')
    if (!btn) return { sidebar: !!document.querySelector('.sidebar'), tabbar: !!document.querySelector('.tabbar') }
    btn.click()
    return new Promise<{ sidebar: boolean; tabbar: boolean }>((resolve) => {
      setTimeout(() => {
        resolve({
          sidebar: !!document.querySelector('.sidebar'),
          tabbar: !!document.querySelector('.tabbar'),
        })
      }, 150)
    })
  }

  /** 侧栏树结构快照（DOM 顺序 = 标签数组顺序）：根级行 + 组节点（含折叠态/成员行）；
      termCols = 各终端当前列数（开关侧栏断言 resize 生效用） */
  w.__e2eSidebarState = () => ({
    setting: ctx.getSidebarVisible(),
    sidebar: !!document.querySelector('.sidebar'),
    tabbar: !!document.querySelector('.tabbar'),
    termCols: [...ctx.terms.current.values()].map((t) => t.cols),
    rows: [...document.querySelectorAll<HTMLElement>('.sidebar .side-tree > *')].map((el) =>
      el.classList.contains('side-group')
        ? {
            kind: 'group' as const,
            name: el.querySelector('.g-name')?.textContent ?? '',
            count: Number(el.querySelector('.g-count')?.textContent ?? 0),
            collapsed: el.classList.contains('collapsed'),
            members: [...el.querySelectorAll<HTMLElement>('.side-tab')].map((m) => ({
              title: m.querySelector('.title')?.textContent ?? '',
              active: m.classList.contains('active'),
            })),
          }
        : {
            kind: 'tab' as const,
            title: el.querySelector('.title')?.textContent ?? '',
            active: el.classList.contains('active'),
          }
    ),
  })

  /** 侧栏标签行驱动（index = 全侧栏 .side-tab 的 DOM 序）：与 __e2eTabMenu 同构，
      'rename' 双击进编辑后填新名提交，其余 = 右键菜单 data-key（'move' 前缀匹配首个移入项） */
  w.__e2eSidebarTab = (index: number, action: string) => {
    const row = document.querySelectorAll<HTMLElement>('.sidebar .side-tab')[index]
    if (!row) return Promise.resolve(false)
    if (action === 'rename') {
      row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }))
      return new Promise<boolean>((resolve) => {
        setTimeout(() => {
          const input = row.querySelector<HTMLInputElement>('input')
          if (!input) return resolve(false)
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
          setter?.call(input, '侧栏改名')
          input.dispatchEvent(new Event('input', { bubbles: true }))
          // Enter 与填值隔一个宏任务（理由同 __e2eTabMenu）：保证提交闭包读到新名
          setTimeout(() => {
            input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
            resolve(true)
          }, 30)
        }, 150)
      })
    }
    if (action === 'click') {
      row.click()
      return Promise.resolve(true)
    }
    const r = row.getBoundingClientRect()
    row.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: Math.round(r.left + 30),
        clientY: Math.round(r.bottom + 4),
      })
    )
    return new Promise<boolean>((resolve) => {
      setTimeout(() => {
        const item =
          action === 'move'
            ? document.querySelector<HTMLElement>('.ctx-item[data-key^="move-"]')
            : document.querySelector<HTMLElement>(`.ctx-item[data-key="${action}"]`)
        item?.click()
        resolve(!!item)
      }, 150)
    })
  }

  /** 侧栏组节点驱动：'toggle' 单击折叠/展开；'broadcast' 点组头广播开关；
      'commit-name' 在组名输入框按 Enter；'menu-<data-key>' 右键后点菜单项 */
  w.__e2eSidebarGroup = (action: string) => {
    const head = document.querySelector<HTMLElement>('.sidebar .side-group-head')
    if (!head) return Promise.resolve(false)
    if (action === 'toggle' || action === 'broadcast') {
      const btn =
        action === 'broadcast'
          ? head.querySelector<HTMLButtonElement>('.g-broadcast')
          : null
      if (action === 'broadcast' && !btn) return Promise.resolve(false)
      ;(btn ?? head).click()
      return new Promise<boolean>((resolve) => void setTimeout(() => resolve(true), 120))
    }
    if (action === 'commit-name') {
      const input = head.querySelector<HTMLInputElement>('input')
      if (!input) return Promise.resolve(false)
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      return Promise.resolve(true)
    }
    if (action.startsWith('menu-')) {
      const r = head.getBoundingClientRect()
      head.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          clientX: Math.round(r.left + 30),
          clientY: Math.round(r.bottom + 4),
        })
      )
      const key = action.slice(5)
      return new Promise<boolean>((resolve) => {
        setTimeout(() => {
          const item = document.querySelector<HTMLElement>(`.ctx-item[data-key="${key}"]`)
          item?.click()
          resolve(!!item)
        }, 150)
      })
    }
    return Promise.resolve(false)
  }

  /** 合成 HTML5 拖拽（侧栏内与拖到窗格使用同一份 dataTransfer）：
      fromIdx = .side-tab DOM 序；target = 'group'（第 gIdx 个组头，入组）或
      'tab'（第 tIdx 个标签行，重排/出组） */
  w.__e2eSidebarDrag = (fromIdx: number, target: 'tab' | 'group', targetIdx: number) => {
    const rows = document.querySelectorAll<HTMLElement>('.sidebar .side-tab')
    const src = rows[fromIdx]
    if (!src) return false
    const dataTransfer = new DataTransfer()
    src.dispatchEvent(new DragEvent('dragstart', { bubbles: true, cancelable: true, dataTransfer }))
    const el =
      target === 'group'
        ? document.querySelectorAll<HTMLElement>('.sidebar .side-group-head')[targetIdx]
        : rows[targetIdx]
    if (!el) return false
    el.dispatchEvent(new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer }))
    el.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
    return true
  }

  /** 文件拖入终端回归（--e2e-drop）：向第 paneIdx 个 .term-pane 派发合成
      dragover+drop，DataTransfer 携带与 paths 等量的合成 File。合成 File 无
      真实拖拽元数据（webUtils 取不到路径），派发前按序预置解析结果
      （setDropPathOverride），事件同步派发完即复位；textOnly=true 模拟
      非文件拖拽（仅 text/plain，无 Files）断言被安全忽略 */
  w.__e2eDropFiles = (paneIdx: number, paths: string[], textOnly = false) => {
    const pane = document.querySelectorAll<HTMLElement>('.term-pane')[paneIdx]
    if (!pane) return false
    const dt = new DataTransfer()
    if (textOnly) {
      dt.setData('text/plain', paths[0] ?? 'plain-text-drag')
    } else {
      for (const p of paths) {
        dt.items.add(new File([new Uint8Array([0])], p.split('/').pop() ?? 'f'))
      }
      setDropPathOverride(paths)
    }
    try {
      pane.dispatchEvent(
        new DragEvent('dragover', { bubbles: true, cancelable: true, dataTransfer: dt })
      )
      pane.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }))
    } finally {
      setDropPathOverride(null)
    }
    return true
  }

  // 单引号引用纯函数直断（--e2e-drop 的转义基准）
  w.__e2eQuotePath = (p: string) => quotePath(p)

  // ── 插件面板回归（--e2e-files）──
  // 开关动作与面板 DOM 快照（常驻 section 的 class 与 body 内帧数）；帧内状态
  // 与键位驱动由主进程经 WebFrameMain 直接执行 JS（跨源 iframe 的唯一通路）
  w.__e2ePanelToggle = () => ctx.togglePluginPanel()
  w.__e2ePanelDom = () => ctx.pluginPanelDom()


  // ── 真实输入回归探针（--e2e-input，主进程用 sendInputEvent 派可信事件驱动）──

  const termsInOrder = () => [...ctx.terms.current.values()]

  /** 焦点归属快照：focused/visible 为 term-pane 下标（DOM 顺序=创建顺序）。
      分屏后显隐由 .tab-view 控制（TermView 不再自管 display），visible 取
      「可见 tab-view 内首个 pane」保持旧语义（单 pane 套件兼容），可见 pane
      总数另给 visibleCount */
  w.__e2eInputState = () => {
    const ae = document.activeElement as HTMLElement | null
    const panes = [...document.querySelectorAll<HTMLElement>('.term-pane')]
    const pane = ae?.closest<HTMLElement>('.term-pane')
    const visiblePanes = panes.filter((p) => !!p.closest<HTMLElement>('.tab-view:not([style*="none"])'))
    return {
      panes: panes.length,
      focused: pane ? panes.indexOf(pane) : -1,
      visible: panes.indexOf(visiblePanes[0] ?? panes[0]!),
      visibleCount: visiblePanes.length,
      ae: String(ae?.className ?? ae?.tagName ?? 'null'),
    }
  }

  /** 全部终端 id（创建顺序，即 terms Map 的 key） */
  w.__e2eIds = () => [...ctx.terms.current.keys()]
  w.__e2eSelection = (id: string) => ctx.terms.current.get(id)?.getSelection()
  w.__e2eModes = (id: string) => ctx.terms.current.get(id)?.modes
  w.__e2eWidths = (id: string) => {
    const row = ctx.terms.current.get(id)?.buffer.active.getLine(0)
    return Array.from({ length: 10 }, (_, i) => row?.getCell(i)?.getWidth())
  }

  /** 分屏布局快照（--e2e-splits/--e2e-zoom）：可见 tab 的 pane 几何（DOM rect +
      xterm cols/rows）、活跃标记与把手矩形（主进程据此派发合成 pointer 拖拽）。
      visible 按 offsetParent 判（display:none 的隐藏 pane——zoom 态/隐藏 tab——
      为 false）；viewW/H 为容器尺寸（zoom 满铺断言的基准） */
  w.__e2eSplitState = () => {
    const view = document.querySelector<HTMLElement>('.tab-view:not([style*="none"])')
    const boxes = [...(view?.querySelectorAll<HTMLElement>('.pane-box') ?? [])]
    const grips = [...(view?.querySelectorAll<HTMLElement>('.pane-grip') ?? [])]
    return {
      viewW: view?.clientWidth ?? 0,
      viewH: view?.clientHeight ?? 0,
      zoomBadge: !!view?.querySelector('.pane-zoom-badge'),
      panes: boxes.map((b) => {
        const id = b.dataset.paneId ?? ''
        const t = ctx.terms.current.get(id)
        return {
          id,
          active: b.classList.contains('active'),
          visible: b.offsetParent !== null,
          zoomed: b.dataset.zoomed === '1',
          left: b.offsetLeft,
          top: b.offsetTop,
          w: b.offsetWidth,
          h: b.offsetHeight,
          cols: t?.cols ?? -1,
          rows: t?.rows ?? -1
        }
      }),
      grips: grips.map((g) => {
        const r = g.getBoundingClientRect()
        return {
          dir: g.dataset.grip ?? '',
          target: g.dataset.target ?? '',
          x: Math.round(r.left + r.width / 2),
          y: Math.round(r.top + r.height / 2)
        }
      })
    }
  }

  /** 第 idx 个终端的 buffer（含 scrollback）里是否出现 sub */
  w.__e2ePaneHas = (idx: number, sub: string) => {
    const t = termsInOrder()[idx]
    if (!t) return false
    const b = t.buffer.active
    let tail = ''
    for (let i = 0; i < b.length; i++) {
      const line = b.getLine(i)
      if (!line) continue
      const text = (line.isWrapped ? tail : '') + line.translateToString(!b.getLine(i+1)?.isWrapped)
      if (text.includes(sub)) return true
      tail = sub.length > 1 ? text.slice(1 - sub.length) : ''
    }
    return false
  }

  /** 第 idx 个终端的 buffer 尾部若干行（e2e 失败时的实况诊断） */
  w.__e2ePaneTail = (idx: number, lines = 6) => {
    const t = termsInOrder()[idx]
    if (!t) return ''
    const b = t.buffer.active
    const out: string[] = []
    for (let i = Math.max(0, b.length - lines); i < b.length; i++) {
      out.push(b.getLine(i)?.translateToString(true) ?? '')
    }
    return out.join('\n')
  }

  /** 第 idx 个终端的滚动视口状态（--e2e-scroll）：buffer 类型/视口行(ydisp)/
      底行(ybase)/总行数/实例 scrollback 配置——断言「贴底跟随」与「用户滚动
      位置保留」的数据面（sb 供失败时诊断回滚配置） */
  w.__e2eScrollState = (idx: number) => {
    const t = termsInOrder()[idx]
    const b = t?.buffer.active
    if (!t || !b) return null
    return { type: b.type, ydisp: b.viewportY, ybase: b.baseY, len: b.length, rows: t.rows, sb: t.options.scrollback }
  }

  w.__e2eScrollSelection = (idx: number, action: 'select' | 'clear' | 'read') => {
    const term = termsInOrder()[idx]
    if (!term) return null
    if (action === 'select') {
      const b = term.buffer.active
      for (let y = b.length - 1; y >= b.viewportY; y--) {
        if (b.getLine(y)?.translateToString(true) === 'SCR_BASE_42') {
          term.select(0, y, 11)
          break
        }
      }
    } else if (action === 'clear') term.clearSelection()
    const overlay = term.element?.querySelector('.xterm-selection')
    return { text: term.getSelection(), top: overlay ? overlay.firstElementChild?.getBoundingClientRect().top ?? null : 'gpu' }
  }

  // 测试目录可能很长。用实际单元格定位软折行和双宽字符，独立于产品链接解析器。
  w.__e2eLinkPoint = (sub: string): { visible: boolean; x?: number; y?: number } | null => {
    const t = termsInOrder().at(-1)
    const screen = t?.element?.querySelector<HTMLElement>('.xterm-screen')
    if (!t || !screen || !sub) return null
    const b = t.buffer.active
    const rect = screen.getBoundingClientRect()
    const cell = b.getNullCell()
    let text = ''
    const offsets: number[] = []
    for (let row = b.viewportY; row < b.viewportY + t.rows; row++) {
      const line = b.getLine(row)
      if (!line) continue
      if (!line.isWrapped) {
        text = ''
        offsets.length = 0
      }
      for (let col = 0; col < t.cols; col++) {
        line.getCell(col, cell)
        if (!cell.getWidth()) continue
        const chars = cell.getChars() || ' '
        text += chars
        for (let i = 0; i < chars.length; ++i) offsets.push((row - b.viewportY) * t.cols + col)
      }
      const start = text.indexOf(sub)
      if (start < 0) continue
      const offset = offsets[start + Math.floor(sub.length / 2)]
      return {
        visible: true,
        x: Math.round(rect.left + (offset % t.cols + 0.5) * rect.width / t.cols),
        y: Math.round(rect.top + (Math.floor(offset / t.cols) + 0.5) * rect.height / t.rows)
      }
    }
    return { visible: false }
  }

  /** 第 idx 个终端的末几行文本（套件失败时的诊断输出；idx 越界返回 null） */
  w.__e2ePaneText = (idx: number): string[] | null => {
    const t = termsInOrder()[idx]
    if (!t) return null
    const b = t.buffer.active
    const lines: string[] = []
    for (let i = Math.max(0, b.length - 5); i < b.length; i++) {
      lines.push(b.getLine(i)?.translateToString(true) ?? '')
    }
    return lines
  }

  /** 第 idx 个终端 buffer 里含 sub 的行（含行号，计数类断言失败的诊断用） */
  w.__e2ePaneLinesWith = (idx: number, sub: string): Array<{ line: number; text: string }> => {
    const t = termsInOrder()[idx]
    if (!t) return []
    const b = t.buffer.active
    const hits: Array<{ line: number; text: string }> = []
    for (let i = 0; i < b.length; i++) {
      const s = b.getLine(i)?.translateToString(true) ?? ''
      if (s.includes(sub)) hits.push({ line: i, text: s.slice(0, 160) })
    }
    return hits
  }

  /** 含 U+FFFD 的终端及行内容（应为空：多字节字符跨 %output chunk 解码损坏的标志） */
  w.__e2eUtf8Bad = () => {
    const bad: Array<{ pane: number; line: string }> = []
    let i = 0
    for (const t of ctx.terms.current.values()) {
      const b = t.buffer.active
      for (let r = 0; r < b.length; r++) {
        const s = b.getLine(r)?.translateToString(true) ?? ''
        if (s.includes('\uFFFD')) {
          bad.push({ pane: i, line: s.slice(0, 60) })
          break
        }
      }
      i++
    }
    return bad
  }

  /** GPU 渲染回归（--e2e-webgl）：WebGL 渲染器的主 canvas（无类名，挂在
      .xterm-screen 下）在上下文创建成功后才入 DOM；addon 的 link 层 canvas
      （xterm-link-layer）在更早的构造期插入、失败路径会残留——用 :not() 把
      判据精确锁定到主 canvas，不受层残留干扰 */
  w.__e2eRenderState = () =>
    [...ctx.terms.current.entries()].map(([id, t]) => ({
      id,
      canvas: !!t.element?.querySelector('canvas:not(.xterm-link-layer)'),
    }))

  // ── 命令面板回归（--e2e-palette）：面板开合由主进程 sendInputEvent 注入
  //    Ctrl+Shift+P（真实快捷键通路），这里只做面板内驱动与状态快照 ──

  /** 面板状态快照（读 DOM）：open/mode(rename 二段)/value/count/selected/items */
  const paletteState = () => {
    const items = [...document.querySelectorAll<HTMLElement>('.palette .palette-item')]
    return {
      open: !!document.querySelector('.palette'),
      mode: document.querySelector('.palette .palette-mode') ? 'rename' : 'cmd',
      value: document.querySelector<HTMLInputElement>('.palette .palette-input')?.value ?? '',
      count: items.length,
      selected: items.findIndex((el) => el.classList.contains('active')),
      empty: !!document.querySelector('.palette .palette-empty'),
      items: items.map((el) => ({
        key: el.dataset.key ?? '',
        label: el.querySelector('.pal-label')?.textContent ?? '',
        disabled: el.classList.contains('disabled'),
      })),
    }
  }
  w.__e2ePaletteState = paletteState

  /** 以 React 受控等价方式填查询词/新名（原生 setter + input 事件，同重命名先例），
      等重渲染后回状态快照 */
  w.__e2ePaletteInput = (text: string) => {
    const input = document.querySelector<HTMLInputElement>('.palette .palette-input')
    if (!input) return Promise.resolve(paletteState())
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return new Promise((resolve) => void setTimeout(() => resolve(paletteState()), 100))
  }

  /** 面板输入框派发键盘事件（ArrowDown/ArrowUp/Enter；Escape 由 window 捕获层处理，
      派发在输入框上同样先经过捕获层） */
  w.__e2ePaletteKey = (key: string) => {
    const input = document.querySelector<HTMLInputElement>('.palette .palette-input')
    if (!input) return Promise.resolve(paletteState())
    input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    return new Promise((resolve) => void setTimeout(() => resolve(paletteState()), 100))
  }

  /** 点击第 idx 个命令项（真实 onClick 链路） */
  w.__e2ePaletteClick = (idx: number) => {
    const el = document.querySelectorAll<HTMLElement>('.palette .palette-item')[idx]
    if (!el) return Promise.resolve(paletteState())
    el.click()
    return new Promise((resolve) => void setTimeout(() => resolve(paletteState()), 120))
  }

  // ── 终端查找回归（--e2e-search）：开合由主进程注入 Ctrl+Shift+F（真实快捷键
  //    通路），这里只做框内驱动与状态快照（palette 同款 DOM 驱动惯例） ──

  /** 查找框状态快照（读 DOM）：open/value/counter/三开关 on 态/输入框焦点 */
  const searchState = () => {
    const root = document.querySelector<HTMLElement>('.term-search')
    return {
      open: !!root,
      value: root?.querySelector<HTMLInputElement>('.term-search-input')?.value ?? '',
      counter: root?.querySelector('.term-search-counter')?.textContent ?? '',
      caseOn: root?.querySelector('[data-key="search-case"]')?.classList.contains('on') ?? false,
      wordOn: root?.querySelector('[data-key="search-word"]')?.classList.contains('on') ?? false,
      regexOn: root?.querySelector('[data-key="search-regex"]')?.classList.contains('on') ?? false,
      inputFocused:
        (document.activeElement as HTMLElement | null)?.classList?.contains('term-search-input') ??
        false,
    }
  }
  w.__e2eSearchState = searchState

  /** 查找词受控填入（原生 setter + input 事件）；组件防抖 150ms + 搜索同步
      执行，400ms 后回快照（计数经 onDidChangeResults 已落 DOM） */
  w.__e2eSearchInput = (text: string) => {
    const input = document.querySelector<HTMLInputElement>('.term-search .term-search-input')
    if (!input) return Promise.resolve(searchState())
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
    setter?.call(input, text)
    input.dispatchEvent(new Event('input', { bubbles: true }))
    return new Promise((resolve) => void setTimeout(() => resolve(searchState()), 400))
  }

  /** 点击查找框内按钮（三开关/跳转/关闭，真实 onClick 链路） */
  w.__e2eSearchClick = (key: string) => {
    const el = document.querySelector<HTMLElement>(`.term-search [data-key="${key}"]`)
    if (!el) return Promise.resolve(searchState())
    el.click()
    return new Promise((resolve) => void setTimeout(() => resolve(searchState()), 400))
  }

  // ── AI Agent 回归（--e2e-agents）：终端右键 → 「启动 AI Agent」子菜单驱动 ──

  /** 对首个 .term-pane 派发真实 contextmenu，等浮层渲染后（可选先点父项展开
      子菜单）按 data-key 点菜单项，走 onContextMenu → ContextMenu action 全链路 */
  w.__e2eTermMenu = (action: string, parentKey?: string) => {
    const pane = document.querySelector<HTMLElement>('.term-pane')
    if (!pane) return Promise.resolve(false)
    const r = pane.getBoundingClientRect()
    pane.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: Math.round(r.left + 40),
        clientY: Math.round(r.top + 40)
      })
    )
    const click = (key: string) =>
      document.querySelector<HTMLElement>(`.ctx-item[data-key="${key}"]`)?.click()
    return new Promise<boolean>((resolve) => {
      setTimeout(() => {
        if (parentKey) click(parentKey)
        setTimeout(() => {
          const el = document.querySelector<HTMLElement>(`.ctx-item[data-key="${action}"]`)
          el?.click()
          resolve(!!el)
        }, 140)
      }, 150)
    })
  }

  /** 右键并展开 agent 子菜单，回子菜单条目快照（key/label），随后两级 Escape
      收场（先子菜单后整个菜单；两次之间留重渲染间隙，window 捕获层监听需换新） */
  w.__e2eAgentMenuState = () => {
    const pane = document.querySelector<HTMLElement>('.term-pane')
    if (!pane) return Promise.resolve({ open: false, items: [] as Array<{ key: string; label: string }> })
    const r = pane.getBoundingClientRect()
    pane.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: Math.round(r.left + 40),
        clientY: Math.round(r.top + 40)
      })
    )
    return new Promise<{ open: boolean; items: Array<{ key: string; label: string }> }>((resolve) => {
      setTimeout(() => {
        document.querySelector<HTMLElement>('.ctx-item[data-key="agent-menu"]')?.click()
        setTimeout(() => {
          const sub = document.querySelector<HTMLElement>('.ctx-submenu')
          const items = [...(sub?.querySelectorAll<HTMLElement>('.ctx-item') ?? [])].map((el) => ({
            key: el.dataset.key ?? '',
            label: el.querySelector('.ctx-label')?.textContent ?? ''
          }))
          const out = { open: !!sub, items }
          // 两级收场（先子菜单后整个菜单）完成后再 resolve：清理事件若晚于
          // 返回，会误关掉调用方紧接着打开的下一个菜单
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
          setTimeout(() => {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
            setTimeout(() => resolve(out), 120)
          }, 120)
        }, 140)
      }, 150)
    })
  }

  /** 子菜单键盘导航：右键 → ArrowDown 逐项走到父项（禁用/分隔项会被导航跳过，
      逐次轮询 .ctx-item.active 定位，禁用态组合无关）→ ArrowRight 展开 →
      Escape 只收子菜单（菜单本体应在）→ 再 Escape 收菜单 */
  w.__e2eAgentMenuKeys = () => {
    const pane = document.querySelector<HTMLElement>('.term-pane')
    if (!pane)
      return Promise.resolve({ opened: false, subGone: false, menuAlive: false, menuGone: false })
    const r = pane.getBoundingClientRect()
    pane.dispatchEvent(
      new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        clientX: Math.round(r.left + 40),
        clientY: Math.round(r.top + 40)
      })
    )
    const key = (k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true }))
    return new Promise<{ opened: boolean; subGone: boolean; menuAlive: boolean; menuGone: boolean }>(
      (resolve) => {
        setTimeout(() => {
          let steps = 0
          const walker = setInterval(() => {
            const cur = document.querySelector<HTMLElement>('.ctx-item.active')
            if (cur?.dataset.key === 'agent-menu' || ++steps > 16) {
              clearInterval(walker)
              key('ArrowRight')
              setTimeout(() => {
                const opened = !!document.querySelector('.ctx-submenu')
                key('Escape')
                setTimeout(() => {
                  const subGone = !document.querySelector('.ctx-submenu')
                  const menuAlive = !!document.querySelector('.ctx-menu')
                  key('Escape')
                  setTimeout(() => {
                    resolve({ opened, subGone, menuAlive, menuGone: !document.querySelector('.ctx-menu') })
                  }, 120)
                }, 120)
              }, 140)
            } else {
              key('ArrowDown')
            }
          }, 60)
        }, 150)
      }
    )
  }

  /** 设置页添加自定义 agent 全链路：切到 agents 区块 → 点「添加」→ 以 React
      受控方式填新行 名称/命令 → Enter 提交（直调 commit，不依赖 blur）。
      返回新行 id（供主进程断言 settingsStore 与子菜单条目） */
  w.__e2eAgentCustomAdd = () => {
    const nav = document.querySelector<HTMLElement>('.settings-nav-item[data-key="nav-agents"]')
    if (!nav) return Promise.resolve({ ok: false, id: '' })
    nav.click()
    return new Promise<{ ok: boolean; id: string }>((resolve) => {
      setTimeout(() => {
        const add = document.querySelector<HTMLButtonElement>('.agent-add')
        if (!add) return resolve({ ok: false, id: '' })
        add.click()
        setTimeout(() => {
          const row = [...document.querySelectorAll<HTMLElement>('.agent-custom-row')].at(-1)
          const id = row?.dataset.id ?? ''
          const nameInput = row?.querySelector<HTMLInputElement>('.agent-name-input')
          const cmdInput = row?.querySelector<HTMLInputElement>('.agent-cmd-input')
          if (!row || !nameInput || !cmdInput) return resolve({ ok: false, id })
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
          nameInput.focus()
          setter?.call(nameInput, 'E2E新增')
          nameInput.dispatchEvent(new Event('input', { bubbles: true }))
          cmdInput.focus()
          setter?.call(cmdInput, 'fake-claude')
          cmdInput.dispatchEvent(new Event('input', { bubbles: true }))
          // Enter 与填值隔一个宏任务（理由同 __e2eTabMenu）：保证提交闭包读到新草稿
          setTimeout(() => {
            cmdInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
            setTimeout(() => resolve({ ok: true, id }), 150)
          }, 30)
        }, 140)
      }, 150)
    })
  }
}
