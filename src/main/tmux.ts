import { nativeTransport, type TransportCodec } from './nativeTransport'
import { tr } from '../shared/i18n'
import { replayScreen } from './replayScreen'
import { KeyModes } from '../shared/keyModes'
import { readModes, PERSISTED, ALTERNATE, PASTE } from './terminalModes'
import { resourceSnapshot } from './resources'
import { interactiveProfile } from './shellMarkers'
import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'child_process'
import { randomInt, randomUUID } from 'crypto'
import { existsSync, readFileSync, statSync } from 'fs'
import os from 'os'
import { basename, join } from 'path'
import { StringDecoder } from 'string_decoder'
import type { Profile } from './profiles'
import type {
  BackgroundTerm,
  CommandStatus,
  PaneGeom,
  PaneSummary,
  PersistedSession,
  SessionTab,
  SplitDir,
  TabGroup,
  TermInfo,
  UnparkedTab
} from '../shared/types'

export type { TermInfo } from '../shared/types'

// 标签 = 私有 socket 服务器里的一个 window（分屏后 window 内可有多个 pane）
interface Tab {
  info: TermInfo
  window: string // @N
  alive: boolean
}

// 移到后台的标签：tmux window 继续活着，但不在前台 tabs 里（windowIds 不含它，
// 标签栏看不见）。分组快照单独留下，前台把组剪掉之后恢复仍能把组带回来
interface Parked {
  info: TermInfo
  window: string
  renamed: boolean
  group?: TabGroup
}

// pane 级记录：termId → 所属 tab 与 tmux pane。首个 pane 的 termId 恒等于
// tabId（term:data / term:exit 通道的 id 语义就是 pane 级 termId，协议不变）
interface PaneRec {
  tabId: string
  pane: string // %N
  profileId?: string
  readOnly?: boolean
  caption?: string
}

interface PendingCommand {
  resolve: (lines: string[]) => void
  reject: (err: Error) => void
  lines: string[]
  expired?: boolean
  inBlock: boolean
  // %begin 帧的序号：%end/%error 必须带相同序号才认。回执块内的内容行不转义
  // （spike 实测 pane 内容里的 "%end-FAKE" 原样出现），若 pane 里恰好显示了
  // 一行完整格式的 %end 会提前截断回执——序号配对把这种碰撞挡掉
  seq: string
  timer: NodeJS.Timeout
}

// 只用于命令参数，避免 tmux 在分词时展开变量或把换行当作下一条命令。
function tmuxToken(s: string): string {
  return '"' + s.replace(/[\\$"]/g, '\\$&').replace(/\n/g, '\\n').replace(/\r/g, '\\r') + '"'
}

// pane 内 /bin/sh -c 执行的单词引用
function shQuote(s: string): string {
  return "'" + s.replace(/'/g, `'\\''`) + "'"
}

// 还原 tmux 控制协议 %output 负载中的八进制转义（\033、\015 等，tmux 恒发 3 位）。
// 字节级操作：除转义外的字节原样保留——其中包括 tmux 未转义、按事件边界
// 拆开的 UTF-8 残段（见 TmuxBackend.emitOutput，需按 pane 重组后再解码）
function unescapeBytes(buf: Buffer): Buffer {
  if (!buf.includes(0x5c)) return buf
  // 负载是已消费帧的独占子区间。转义每 4 字节缩至 1 字节，可原地压缩。
  let written = 0
  const oct = (b: number | undefined): boolean => b !== undefined && b >= 0x30 && b <= 0x37
  for (let i = 0; i < buf.length; ) {
    if (buf[i] === 0x5c && oct(buf[i + 1]) && oct(buf[i + 2]) && oct(buf[i + 3])) {
      buf[written++] = ((buf[i + 1]! - 0x30) << 6) | ((buf[i + 2]! - 0x30) << 3) | (buf[i + 3]! - 0x30)
      i += 4
    } else {
      buf[written++] = buf[i]!
      i++
    }
  }
  return buf.subarray(0, written)
}

const CMD_TIMEOUT_MS = 8000
const PASTE_DEBOUNCE_MS = 5
const FLUSH_CHUNK = 2048
const HEX_DIGITS = Buffer.from('0123456789abcdef')
// Reinterpret the same four bytes on both sides, including on big-endian machines.
const OCTAL_WORDS = new Uint32Array(256)
const octets = new Uint8Array(OCTAL_WORDS.buffer)
for (let b = 0; b < 256; b++) {
  octets.set([0x5c, 0x30 + (b >> 6), 0x30 + ((b >> 3) & 7), 0x30 + (b & 7)], b * 4)
}
const RESIZE_DEBOUNCE_MS = 120
// %layout-change 合并对账的防抖：拖拽与连锁重排会连发事件
const PANE_SYNC_DEBOUNCE_MS = 150
// "%output " 的字节前缀（onData 里做字节级行分发用）
const OUT_PREFIX = Buffer.from('%output ')

const delay = (ms: number) => new Promise<void>((r) => void setTimeout(r, ms))

// 「空闲 shell」的 pane_current_command 取值集：tmux 报告 pane 前台进程名，
// shell 本体在提示符待命时就是这些名字（login/参数形态不出现，comm 名恒裸）。
// 不在此集内 = 前台有别的程序在跑（vim/ssh/sleep/python REPL…）= 在保
const IDLE_SHELL_CMDS = new Set([
  'sh', 'bash', 'zsh', 'fish', 'dash', 'ksh', 'mksh', 'csh', 'tcsh',
  'yash', 'elvish', 'xonsh', 'oil', 'osh', 'nu', 'nushell', 'pwsh', 'powershell'
])

/** shell 是否还挂着活子进程（后台任务/挂起的作业）：pane_current_command 只看
    前台，`sleep 300 &` 时的报值仍是 shell 本体——用 /proc 的 children 判定。
    读不到（进程已死/文件缺失）视为无子进程；目标是 Linux，/proc 恒在 */
function shellHasLiveChildren(pid: string): boolean {
  try {
    const kids = readFileSync(`/proc/${pid}/task/${pid}/children`, 'utf8').trim()
    if (!kids) return false
    return kids.split(/\s+/).some((k) => {
      try {
        process.kill(Number(k), 0)
        return true
      } catch {
        return false
      }
    })
  } catch {
    return false
  }
}

/**
 * 基于 tmux Control Mode 的终端后端：
 * 每个"标签"= 私有 socket tmux 服务器里的一个 window，分屏后 window 内可有
 * 多个 pane（每个 pane 一个 termId，输出经 %output 事件流出、输入经 send-keys
 * 写入），PTY 生命周期由 tmux 托管。pane 布局的唯一权威是 tmux server：
 * 渲染层只上报 window 总尺寸（resize-window），pane 几何经 %layout-change
 * 触发 list-panes 对账后以 term:panes 推送。
 */
export class TmuxBackend {
  private proc: ChildProcessWithoutNullStreams | null = null
  private tabs = new Map<string, Tab>()
  // 后台标签。pane 映射仍留着（恢复时首 pane 的 termId 必须还是 tabId），
  // 输出在 emitOutput 里直接丢掉，拉回前台时用 capture-pane 回放
  private parked = new Map<string, Parked>()
  // %N → termId；paneRecords 是反向全表（termId → {tabId, pane}）
  private paneToTerm = new Map<string, string>()
  private paneRecords = new Map<string, PaneRec>()
  private windowToTerm = new Map<string, string>()
  private pending: PendingCommand[] = []
  /** 行帧缓冲（字节级）：tmux 负载含未经转义的原样 UTF-8，先按 0x0A 分行再谈解码
      （多字节字符的组成字节均 ≥0x80，不可能与帧分隔符混淆） */
  private frameParts: Buffer[] = []
  private readonly runs = new Uint32Array(4 * 128)
  nativeBytes = 0
  get transport() { return this.codec ? 'rust' : 'typescript' }
  private session = ''
  private sessionName = ''
  private socketName = ''
  private serverPid = ''
  private autoWindow = ''
  private autoWindowKilled = false
  private inputBuffers = new Map<string, Uint8Array[]>()
  private inputTimers = new Map<string, NodeJS.Timeout>()
  // resize-window（window 总尺寸，键控任意 pane 的 termId）与 resize-pane
  // （拖拽把手，键控目标 pane 的 termId）分表防抖——首 pane 的 termId == tabId，
  // 两条通路可能同时指向它，混表会互相吞定时器
  private resizeTimers = new Map<string, NodeJS.Timeout>()
  private undoLayouts = new Map<string, string>()
  private paneResizeTimers = new Map<string, NodeJS.Timeout>()
  // %layout-change → syncPanes 的合并防抖（window → timer）：拖拽/连锁重排会
  // 连发多条 layout 事件，只需最后一次的权威几何
  private paneSyncTimers = new Map<string, NodeJS.Timeout>()
  // \ek 标题序列跨 %output 事件分片时的残片缓存（pane id → 残片）
  private titleHold = new Map<string, string>()
  // %output 重组解码器（pane id → decoder）：tmux 可能把一个多字节字符按事件
  // 边界拆成两段原样（不转义）字节流，行帧里还夹着 "\n%output %N " 帧头，
  // 流级解码永远重组不回来——必须把负载字节按 pane 攒着解码，
  // StringDecoder 会把不完整序列留到下一个事件
  private paneDecoders = new Map<string, StringDecoder>()
  // 早期事件暂存：瞬逝命令（echo/一次性脚本）的 %output 与 %window-close 可能
  // 先于 new-window 回执到达，而 pane→id / window→id 映射要等回执解析后才建立
  // ——未知 id 的事件不能直接丢（否则输出与退出通知都静默丢失，交互 shell 的
  // 提示符到得晚从未暴露；插件快捷命令让它成一等场景）。create() 注册映射后
  // 原路冲刷输出/补发退出；已清理 pane 的迟到输出仍丢弃
  private earlyOutputs = new Map<string, Buffer[]>()
  private earlyWindowCloses = new Set<string>()
  private gonePanes = new Set<string>()
  // 会话恢复的标签集合：渲染层取走回放（takeReplay）前，其 %output 一律丢弃——
  // takeReplay 时的 capture-pane 快照必然覆盖取走时刻之前的全部屏幕内容
  private replayPending = new Set<string>()
  private disposed = false
  private recovering = false
  private resumeRetry?: () => void
  private retryDelay = 10000
  private replayTail = new Map<string, string[]>()
  // 以原始 tmux 窗格号为键，跨标签移动时渲染层 id 会变化。
  private sleeping = new Set<string>()
  private traffic = new Map<string, number>()
  private keys = new Map<string, KeyModes>()
  private modeTail = new Map<string, string>()
  private modes = new Map<string, number>()
  private tasks = new Map<string, CommandStatus>()
  // 未使用 OSC 133 的 Readline 在提示符开启括号粘贴，交出前台时关闭。
  private editors = new Set<string>()
  // 附着和窗格对账完成前，新建标签必须等待。
  private starting: Promise<TermInfo[]> | null = null

  constructor(
    private emit: (channel: string, ...args: unknown[]) => void,
    /** 当前生效的回滚行数（settings.scrollbackLines）：takeReplay 抓取行数与
        history-limit 下发的单一来源，由 index.ts 注入 settingsStore getter */
    private getScrollback: () => number,
    private shellSettings: () => { shellIntegration: boolean; commandHistory: boolean },
    private isPluginProfile: (profile: Profile) => boolean,
    private codec: TransportCodec | null = nativeTransport ?? null
  ) {}

  /**
   * 启动后端。传入 attach（上次会话的持久化记录）时尝试附着既有服务器并恢复
   * 标签（返回恢复的 TermInfo[]，顺序即标签栏顺序）。原服务已结束才新建。
   */
  async start(attach?: PersistedSession): Promise<TermInfo[]> {
    if (this.starting) return this.starting
    if (this.proc) return []
    // 先登记门闩再执行：create() 等外部入口据此等待，杜绝与附着流程交错
    const p = this.doStart(attach)
    this.starting = p
    try {
      return await p
    } finally {
      this.starting = null
    }
  }

  private async doStart(attach?: PersistedSession): Promise<TermInfo[]> {
    this.recovering = !!attach
    while (attach && !this.disposed) {
      try {
        const restored = await this.startAttach(attach)
        await this.configureSession().catch((e) => console.error('[tmux] session options:', e))
        if (!this.proc) throw Error('tmux disconnected during session restore')
        this.connected()
        return restored
      } catch (e) {
        console.error('[tmux] attach failed:', e)
        await this.stopClient()
        // 这批标签尚未交给渲染进程。下次附着重新对账，不能复用半途创建的映射。
        for (const id of this.tabs.keys()) this.cleanupTab(id)
        for (const id of this.parked.keys()) this.dropParked(id)
        if (await this.serverGone(attach.socketName, attach.sessionName)) break
        await this.waitForRetry()
      }
    }
    if (this.disposed) return []
    await this.startFresh()
    await this.configureSession()
    return []
  }

  private async configureSession(): Promise<void> {
    // Codex 等全屏程序会先查询所在 tmux 会话是否支持鼠标。关闭时它们不请求
    // 鼠标上报，xterm 在备用屏幕上就会把滚轮转成方向键，误触输入历史。
    // 在首个真实 pane 启动前设好，仅影响本会话，普通 shell 仍由 xterm 回滚。
    await this.send(`set-option -t ${this.session} mouse on`)
    // tmux 3.2 默认 screen 只声明 8 色。保留用户配置的其他 terminfo 及 profile 的 -e TERM。
    const [term] = await this.send(`show-options -v -t ${this.session} default-terminal`)
    if (term === 'screen') {
      await this.send(`set-option -t ${this.session} default-terminal screen-256color`)
    }
    await this.applyScrollback()
  }

  /**
   * 把回滚行数下发为 tmux 全局 pane 选项（set-option -gp history-limit）。
   * 隔离 socket 实测的语义边界：
   * - 只对「此后创建」的 pane 生效——tmux 的 pane 历史容量冻结在创建时刻，
   *   事后 set-option -p 只改选项表、网格不跟（既有 pane 保持旧上限，设置页
   *   文案已说明「仅新标签生效」）
   * - 必须等会话存在后经控制通道下发：一次性 client 预设全局再退出时，零会话
   *   服务器随之退场、全局选项丢失
   * - fresh 启动的自动窗口 pane 拿到的是 tmux 默认 2000，但它在首个真实标签
   *   建成后即被 kill（见 create()），只存活几秒、无用户历史，不作处理
   */
  async applyScrollback(): Promise<void> {
    const n = Math.round(this.getScrollback())
    if (!Number.isFinite(n) || n <= 0) return
    await this.send(`set-option -gp history-limit ${n}`)
  }

  /** tmux 私有 socket 目录（spawn 只传 -L 名，路径规则与 tmux 一致）。
      tmux 的实际落盘是 <TMPDIR>/tmux-<uid>/<name>：设了 TMUX_TMPDIR 时也要
      拼上 tmux-<uid> 子层，否则 attach 的 existsSync 判空错误回落全新启动 */
  private socketDir(): string {
    const uid = process.getuid?.() ?? 0
    return join(process.env.TMUX_TMPDIR ?? '/tmp', `tmux-${uid}`)
  }

  // attach 失败可能仅是客户端故障。单独查询服务器，超时、权限错误等均保留存档。
  private async serverGone(socket: string, session: string): Promise<boolean> {
    try {
      statSync(join(this.socketDir(), socket))
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return false
      // Unix socket 被临时移走时，tmux 进程和任务仍可能存活。
      if (!this.serverPid) return true
      try {
        process.kill(Number(this.serverPid), 0)
        return false
      } catch (err) {
        return (err as NodeJS.ErrnoException).code === 'ESRCH'
      }
    }
    return new Promise((resolve) => {
      execFile('tmux', ['-L', socket, 'list-sessions', '-F', '#{session_name}'],
        { timeout: 2000, env: { ...process.env, LC_ALL: 'C' } }, (err, out, stderr) => {
          resolve(err ? /^no server running on /.test(stderr) : !out.split('\n').includes(session))
        })
    })
  }

  get disconnected(): boolean { return this.recovering }

  get connectionState(): 'failed' | 'connecting' | 'ready' {
    return this.resumeRetry ? 'failed' : this.recovering ? 'connecting' : 'ready'
  }

  // Resume only the original control client, never a replacement connection.
  pauseStartupOutput(): () => void {
    const stream = this.proc?.stdout
    stream?.pause()
    return () => { stream?.resume() }
  }

  retryConnection(): void { this.resumeRetry?.() }

  private waitForRetry(): Promise<void> {
    if (this.disposed) return Promise.resolve()
    this.recovering = true
    return new Promise((resolve) => {
      const resume = () => {
        clearTimeout(timer)
        this.resumeRetry = undefined
        if (!this.disposed) this.emit('term:connection', 'connecting')
        resolve()
      }
      const timer = setTimeout(resume, this.retryDelay)
      this.retryDelay = Math.min(this.retryDelay * 2, 60000)
      this.resumeRetry = resume
      this.emit('term:connection', 'failed')
    })
  }

  private connected(): void {
    this.recovering = false
    this.retryDelay = 10000
    this.emit('term:connection', 'ready')
  }

  private spawnClient(socketName: string, attach?: string): void {
    this.socketName = socketName
    const args = ['-C', '-u', '-L', socketName]
    if (attach) args.push('attach-session', '-t', '=' + attach)
    this.proc = spawn('tmux', args, { cwd: os.homedir() })
    const proc = this.proc
    proc.stdout.on('data', (chunk: Buffer) => this.proc === proc && this.onData(chunk))
    proc.stderr.on('data', (chunk: Buffer) => console.error('[tmux]', chunk.toString()))
    // tmux 缺失（spawn ENOENT）等进程级失败：error 事件不处理会把主进程崩掉，
    // 走与退出相同的通知语义，让渲染层拿到 term:exit 而不是应用闪退
    proc.on('error', (err) => {
      console.error('[tmux] process error:', err.message)
      if (this.proc === proc) this.clientLost()
    })
    // 服务器先死时对 stdin 的残留写入会 EPIPE，同样不能变成未处理 error
    proc.stdin.on('error', () => undefined)
    proc.on('exit', () => this.proc === proc && this.clientLost())
  }

  /** 附着失败时只结束控制客户端，保留服务器上的任务。 */
  private async stopClient(): Promise<void> {
    this.session = ''
    this.sessionName = ''
    const proc = this.proc
    this.proc = null
    this.resetProtocol()
    if (!proc) return
    proc.removeAllListeners('exit')
    proc.stdin.end()
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        proc.kill()
        resolve()
      }, 800)
      proc.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
  }

  private resetProtocol(): void {
    this.frameParts.length = 0
    this.pending.forEach((p) => {
      clearTimeout(p.timer)
      p.reject(new Error('tmux client stopped'))
    })
    this.pending = []
  }

  // 占位超时后仍等不到结束帧，原控制流已无法同步。只重连同一命名会话，
  // 不重放写入，也不把旧连接上的回执交给新连接。旧进程事件由 proc 身份过滤。
  private clientLost(): void {
    this.proc = null
    this.resetProtocol()
    if (this.recovering) return
    if (this.disposed || this.starting || !this.sessionName || !this.windowToTerm.size) {
      this.onGone()
      return
    }
    void this.recover()
  }

  private reconnectClient(): void {
    const old = this.proc
    if (!old) return
    old.kill()
    this.clientLost()
  }

  private async recover(): Promise<void> {
    this.recovering = true
    this.emit('term:connection', 'connecting')
    for (const timer of this.inputTimers.values()) clearTimeout(timer)
    this.inputTimers.clear()
    this.inputBuffers.clear()
    this.paneDecoders.clear()
    this.titleHold.clear()
    this.modeTail.clear()
    // 断线期间可能错过结束标记，不能把未知结果一直显示为运行中。
    for (const [id, status] of this.tasks) {
      if (!status.started) continue
      this.tasks.delete(id)
      this.emit('term:task', id, {}, false)
    }
    for (let attempt = 0; !this.disposed; attempt++) {
      if (attempt >= 3) {
        if (await this.serverGone(this.socketName, this.sessionName)) {
          if (this.disposed) return
          this.onGone()
          for (const id of this.parked.keys()) {
            this.dropParked(id)
            this.emit('background:closed', id)
          }
          this.connected()
          return
        }
        await this.waitForRetry()
      } else if (attempt) await delay(300 * attempt)
      if (this.disposed) return
      const repaint: string[] = []
      for (const [id, rec] of this.paneRecords) {
        if (this.parked.has(rec.tabId) || this.sleeping.has(id)) continue
        this.replayPending.add(id)
        repaint.push(id)
      }
      try {
        this.spawnClient(this.socketName, this.sessionName)
        const client = this.proc
        const [session] = await this.send("display-message -p '#{session_id} #{session_name} #{pid}'")
        if (session !== `${this.session} ${this.sessionName} ${this.serverPid}`) throw new Error('session changed')
        const live = await this.liveWindows()
        for (const win of [...this.windowToTerm.keys()]) {
          if (!live.has(win)) this.onLine('%window-close ' + win)
          else await this.syncPanes(win, true)
        }
        // 创建窗口时若控制连接中断，tmux 可能已执行命令但回执丢失。
        // 仅接管身份核验通过的原会话内的新窗口，保持在后台，不改变当前焦点。
        for (const [win, w] of live) {
          if (this.windowToTerm.has(win) || this.earlyWindowCloses.has(win)) continue
          this.adoptParked({ id: randomUUID(), windowId: win, title: w.name || tr('恢复的终端'),
            profileId: 'restored' }, w.pane, win, [])
          await this.syncPanes(win, true)
        }
        // 限制并发的长历史快照。新接管的窗格由挂载时的 replayTerm 负责。
        for (const id of repaint) {
          if (this.disposed || client !== this.proc) throw new Error('client disconnected')
          const text = await this.takeReplay(id, true)
          if (text) this.emit('term:repaint', id, text)
        }
        if (!client || client !== this.proc) throw new Error('client disconnected')
        this.connected()
        this.emit('session:reconciled')
        return
      } catch (e) {
        console.warn('[tmux] reconnect failed', e)
        const failed = this.proc
        this.proc = null
        failed?.kill()
        this.resetProtocol()
      }
    }
  }

  /** 全新启动：私有 socket 服务器 + 收编 tmux 自动创建的会话 */
  private async startFresh(): Promise<void> {
    this.serverPid = ''
    // PID 可重用，不能用它定位一个“新”服务器，否则可能接入旧实例。
    this.session = ''
    this.sessionName = ''
    this.autoWindowKilled = false
    this.autoWindow = ''
    this.earlyOutputs.clear()
    this.earlyWindowCloses.clear()
    this.gonePanes.clear()
    this.spawnClient(`termmgr-${randomInt(2 ** 46)}`)

    // tmux -C 启动时自动创建并挂载一个会话（含一个默认 shell 窗口）。
    // 等它就绪后收编：改名作为工作会话；绝不能 kill 最后一个会话（服务器会随之退出）。
    for (let i = 0; i < 24 && !this.session; i++) {
      try {
        const r = await this.send(`display-message -p '#{session_id}'`, true, 1200)
        const s = r[r.length - 1]?.trim() ?? ''
        if (s.startsWith('$')) this.session = s
      } catch {
        await delay(200)
      }
    }
    if (!this.session) {
      // 兜底：自建会话并挂载
      const r = await this.send(`new-session -d -P -F '#{session_id}' -s tmgr-${process.pid}`)
      this.session = r[r.length - 1]?.trim() ?? ''
      if (!this.session.startsWith('$')) throw new Error('tmux: server not ready')
      await this.send(`attach-session -t ${this.session}`)
    } else {
      await this.send(`rename-session -t ${this.session} tmgr-${process.pid}`)
      const w = await this.send(`display-message -p '#{window_id}'`)
      this.autoWindow = w[w.length - 1]?.trim() ?? ''
    }
    this.sessionName = `tmgr-${process.pid}`
    const [pid] = await this.send("display-message -p '#{pid}'")
    if (!/^\d+$/.test(pid)) throw Error('tmux: missing server pid')
    this.serverPid = pid
    this.connected()
  }

  private async liveWindows(): Promise<Map<string, { pane: string; name: string }>> {
    const wins = await this.send(`list-windows -t ${this.session} -F '#{window_id} #{pane_id} #{window_name}'`)
    const live = new Map<string, { pane: string; name: string }>()
    for (const row of wins) {
      const m = row.match(/^(@\d+)\s+(%\d+)\s+(.*)$/)
      if (m) live.set(m[1], { pane: m[2], name: m[3] })
    }
    if (!live.size) throw new Error('no live windows to restore')
    return live
  }

  /** 直接附着存档指定的会话，不创建临时会话，也不清理同一服务器的其他会话。 */
  private async startAttach(a: PersistedSession): Promise<TermInfo[]> {
    if (!existsSync(join(this.socketDir(), a.socketName))) {
      throw new Error(`socket missing: ${a.socketName}`)
    }
    this.spawnClient(a.socketName, a.sessionName)
    const rows = await this.send("display-message -p '#{session_id} #{session_name} #{pid}'")
    const target = rows[0]?.match(/^(\$\d+) (.+) (\d+)$/)
    if (!target || target[2] !== a.sessionName) throw new Error('saved session not found')
    this.session = target[1]
    this.sessionName = target[2]
    this.serverPid = target[3]

    // 窗口对账：sessions.json 记录的顺序 = 标签栏顺序（权威），tmux 侧多余的是
    // 崩溃后未及落盘的新建窗口 → 收养（新 id，标题取窗口名）；记录里已死的窗口丢弃
    const live = await this.liveWindows()

    const restored: TermInfo[] = []
    const hit = new Set<string>()
    for (const saved of a.tabs) {
      const w = live.get(saved.windowId)
      if (!w) continue
      hit.add(saved.windowId)
      const info: TermInfo = {
        id: saved.id,
        profileId: saved.profileId,
        title: saved.title,
        color: saved.color,
        pinned: saved.pinned,
        groupId: saved.groupId
      }
      this.adopt(info, w.pane, saved.windowId)
      restored.push(info)
    }
    // 后台标签不进恢复列表：进程还在，等用户从列表拉回，或启动询问里选择恢复
    for (const saved of a.background ?? []) {
      if (hit.has(saved.windowId)) continue
      const w = live.get(saved.windowId)
      if (!w) continue
      hit.add(saved.windowId)
      this.adoptParked(saved, w.pane, saved.windowId, a.groups)
    }
    for (const [win, w] of live) {
      if (hit.has(win)) continue
      const info: TermInfo = { id: randomUUID(), profileId: 'restored', title: w.name || tr('会话') }
      this.adopt(info, w.pane, win)
      restored.push(info)
    }
    await Promise.all([...this.windowToTerm.keys()].map((w) => this.syncPanes(w, true)))
    return restored
  }

  // 渲染进程重建。复用服务器的现有映射，阻止旧输出越过新快照。
  restartView() {
    for (const [id, rec] of this.paneRecords) {
      if (this.tabs.has(rec.tabId)) this.replayPending.add(id)
    }
    return [...this.tabs.values()].filter((tab) => tab.alive).map((tab) => ({ ...tab.info }))
  }

  /** 渲染层可能在首次附着后才加载，在返回会话快照前补发最新布局。 */
  async refreshLayouts(): Promise<void> {
    await Promise.all([...this.tabs.values()].map((t) => this.syncPanes(t.window)))
  }

  /** 登记一个后台标签（不回放、不推给渲染层）。额外 pane 由 syncPanes 静默补登记 */
  private adoptParked(saved: SessionTab, pane: string, window: string, groups: TabGroup[]): void {
    const info: TermInfo = {
      id: saved.id,
      profileId: saved.profileId,
      title: saved.title,
      color: saved.color,
      pinned: saved.pinned,
      groupId: saved.groupId
    }
    const group = saved.groupId ? groups.find((g) => g.id === saved.groupId) : undefined
    this.parked.set(info.id, { info, window, renamed: !!saved.renamed, group })
    this.registerPane(info.id, info.id, pane)
    this.windowToTerm.set(window, info.id)
  }

  /** 登记一个恢复的标签（首 pane 挂起回放等待渲染层取走），并异步对账该 window 的全部 pane */
  private adopt(info: TermInfo, pane: string, window: string): void {
    this.tabs.set(info.id, { info, window, alive: true })
    this.replayPending.add(info.id)
    this.registerPane(info.id, info.id, pane)
    this.windowToTerm.set(window, info.id)
  }

  /** 当前服务器身份（会话持久化用）；未启动或已终止时为 null */
  describe(): { socketName: string; sessionName: string } | null {
    return !this.disconnected && this.proc && this.sessionName && this.session
      ? { socketName: this.socketName, sessionName: this.sessionName }
      : null
  }

  /** tabId → windowId 的活动映射（会话落盘时与渲染层 UI 态对账用） */
  windowIds(): Map<string, string> {
    const m = new Map<string, string>()
    for (const [id, t] of this.tabs) m.set(id, t.window)
    return m
  }

  /** 取标签的 TermInfo 快照（会话落盘对新标签兜底用） */
  tabInfo(id: string): TermInfo | undefined {
    const t = this.tabs.get(id)
    return t ? { ...t.info } : undefined
  }

  /**
   * 取走一个恢复标签的屏幕回放（渲染层 TermView 挂载后调用）：
   * capture-pane -e 拿带颜色（SGR 序列以字面 ESC 字节原样返回，spike 实测）的
   * 历史+整屏内容，再用 display-message 的 pane 光标位置换算成 xterm 绝对定位序列
   * 拼在末尾——shell 场景光标回到提示符行尾，全屏应用（vim/htop）也精确。
   * 此前该 pane 的 %output 全部被丢弃（本快照必含）；取走后输出流恢复直推。
   * 在 capture 的 %end 同步划定边界，同批次后续输出追加到快照末尾。
   */
  async takeReplay(id: string, strict = false): Promise<string> {
    this.sleeping.delete(id)
    const status = this.tasks.get(id)
    if (status) this.emit('term:task', id, status, false)
    const rec = this.paneRecords.get(id)
    if (!rec || !this.replayPending.has(id)) return ''
    // 快照之前的字节流可能已中断。旧屏残片不能和快照之后的输出拼在一起。
    this.paneDecoders.delete(rec.pane)
    this.titleHold.delete(rec.pane)
    let text = ''
    try {
      // 屏幕快照不含终端模式。程序还在运行，恢复的 xterm 收不到最初的 DECSET。
      const state = await this.send(
        `display-message -p -t ${rec.pane} '#{cursor_y} #{cursor_x} ` +
        '#{mouse_standard_flag} #{mouse_button_flag} #{mouse_all_flag} #{mouse_sgr_flag} ' +
        '#{alternate_on} #{pane_height} #{alternate_saved_y} #{alternate_saved_x} ' +
        "#{cursor_flag} #{keypad_cursor_flag} #{keypad_flag} #{@tmgr_modes}'"
      )
      const fields = (state.at(-1) ?? '').split(' ')
      const alt = fields[6]
      const mask = ((this.modes.get(id) ?? Number(fields[13])) & PERSISTED) | (alt === '1' ? ALTERNATE : 0)
      this.modes.set(id, mask)
      const capture = `capture-pane -p -e -t ${rec.pane}`
      const [lines, saved] = await Promise.all([
        this.send(`${capture} -S -${Math.round(this.getScrollback())}`, true, CMD_TIMEOUT_MS, () => {
          if (this.replayPending.has(id)) this.replayTail.set(id, [])
        }),
        alt === '1' ? this.send(`${capture} -a -q`) : []
      ])
      text = replayScreen(fields, mask, this.keys.get(rec.pane), lines, saved)
    } catch (e) {
      if (strict) throw e
      console.error('[tmux] replay capture failed:', e)
    } finally {
      text += this.replayTail.get(id)?.join('') ?? ''
      this.replayTail.delete(id)
      if (!this.sleeping.has(id)) this.replayPending.delete(id)
    }
    return text
  }

  /** 服务器不可用（退出/启动失败）：所有会话终结（每个 pane 各发一条 term:exit） */
  private onGone(): void {
    this.proc = null
    this.resetProtocol()
    for (const [id, tab] of this.tabs) {
      if (tab.alive) {
        tab.alive = false
        this.exitAllPanes(id, -1)
      }
      this.cleanupTab(id)
    }
  }

  /** 一个 window 的全部 pane 各发 term:exit 并清理 pane 级状态（tab 级由 cleanupTab 收尾） */
  private exitAllPanes(tabId: string, code: number): void {
    for (const [pid, rec] of [...this.paneRecords]) {
      if (rec.tabId === tabId) {
        this.emit('term:exit', pid, code)
        this.cleanupPane(pid)
      }
    }
  }

  private onData(chunk: Buffer): void {
    // 字节级行帧：帧缓冲绝不做字符串解码（解码只在「整行非 %output」与
    // 「按 pane 重组后的负载」两个安全位置发生）
    // 合并同一读取批次中连续的同窗格输出，控制帧、窗格切换均先冲刷。
    let pane = ''
    let inspectModes = false
    const parts: Buffer[] = []
    const flush = () => {
      if (!parts.length) return
      this.emitOutput(pane, parts.length === 1 ? parts[0] : Buffer.concat(parts), inspectModes)
      inspectModes = false
      parts.length = 0
    }
    // 长帧跨多次读取时只扫描新字节，到换行再拼一次，避免反复复制和扫描整个前缀。
    let start = 0
    let idx: number
    while (start < chunk.length) {
      // Rust consumes only complete %output runs. Replies (including capture-pane text
      // resembling protocol frames), cut frames and short reads use the reference path.
      if (this.codec && !this.pending[0]?.inBlock && !this.frameParts.length &&
          chunk.length - start >= 512 && chunk[start] === 37) {
        const input = start === 0 ? chunk : chunk.subarray(start)
        const count = this.codec.decode(input, this.runs)
        if (count) {
          let offset = 0
          for (let i = 0; i < count * 4; i += 4) {
            const next = '%' + this.runs[i]
            if (pane !== next) flush()
            pane = next
            inspectModes ||= !!this.runs[i + 3]
            parts.push(input.subarray(offset, offset + this.runs[i + 2]))
            offset = this.runs[i + 1]
          }
          start += offset
          this.nativeBytes += offset
          continue
        }
      }
      idx = chunk.indexOf(0x0a, start)
      if (idx < 0) break
      let lineBytes = chunk.subarray(start, idx)
      start = idx + 1
      if (this.frameParts.length) {
        this.frameParts.push(lineBytes)
        lineBytes = Buffer.concat(this.frameParts)
        this.frameParts.length = 0
      }
      if (!this.pending[0]?.inBlock && lineBytes.subarray(0, 8).equals(OUT_PREFIX)) {
        // %output <pane> <payload>：payload 保持字节，交 pane 级重组解码
        const rest = lineBytes.subarray(8)
        const sp = rest.indexOf(0x20)
        if (sp !== -1) {
          const next = rest.subarray(0, sp).toString()
          if (pane !== next) flush()
          pane = next
          inspectModes = true
          parts.push(unescapeBytes(rest.subarray(sp + 1)))
        }
      } else {
        // 回执/事件行是 tmux 生成的完整文本行（无跨行多字节问题），整行解码安全
        flush()
        this.onLine(lineBytes.toString('utf8'))
      }
    }
    if (start < chunk.length) this.frameParts.push(chunk.subarray(start))
    flush()
  }

  /** pane 级负载解码：StringDecoder 把不完整的多字节序列留到下一个 %output
      事件，重组 tmux 按事件边界拆开的字符 */
  private emitOutput(pane: string, payload: Buffer, inspectModes = true): void {
    if (payload.length === 0) return
    const id = this.paneToTerm.get(pane)
    if (id) {
      const rec = this.paneRecords.get(id)
      this.traffic.set(pane, (this.traffic.get(pane) ?? 0) + payload.byteLength)
      if ((inspectModes && payload.includes(27)) || this.modeTail.has(id)) this.trackModes(id, pane, payload)
      // 后台标签的输出丢掉：拉回前台时 capture-pane 会覆盖停泊期间的屏幕
      if (rec && this.parked.has(rec.tabId)) return
    }
    if (!id) {
      // 映射未建立：暂存等 create() 冲刷；已清理的 pane 是迟到事件，丢弃。
      // 暂存有界（pane 数与每 pane 块数都封顶），永不注册的 pane 不会积压
      if (this.gonePanes.has(pane)) return
      if (!this.earlyOutputs.has(pane) && this.earlyOutputs.size >= 32) {
        const oldest = this.earlyOutputs.keys().next().value
        if (oldest !== undefined) this.earlyOutputs.delete(oldest)
      }
      const list = this.earlyOutputs.get(pane) ?? []
      if (list.length < 64) list.push(payload)
      this.earlyOutputs.set(pane, list)
      return
    }
    // 恢复标签尚未取走回放：丢弃（takeReplay 的 capture 快照必然覆盖此刻之前的
    // 全部屏幕内容，直推反而会与回放内容重复）
    if (this.replayPending.has(id) && !this.replayTail.has(id)) return
    let dec = this.paneDecoders.get(pane)
    if (!dec) {
      dec = new StringDecoder('utf8')
      this.paneDecoders.set(pane, dec)
    }
    const text = dec.write(payload)
    if (!text) return
    const converted = this.convertTmuxTitle(pane, text)
    if (!converted) return
    const tail = this.replayTail.get(id)
    if (tail) tail.push(converted)
    else this.emit('term:data', id, converted)
  }

  // 在丢弃后台正文前识别 OSC 133。仅存开始时间、时长与退出码，兼容 BEL 和 ST 分片。
  private trackCommand(id: string, event: string, value?: string): void {
    const started = this.tasks.get(id)?.started
    if (event === 'D' && !started) return
    const status: CommandStatus = event === 'C' ? { started: Date.now() } : {
      seconds: Math.max(0, Math.floor((Date.now() - started!) / 1000)),
      code: value && /^\d{1,5}$/.test(value) ? Number(value) : undefined
    }
    this.tasks.set(id, status)
    const tab = this.paneRecords.get(id)?.tabId
    if (tab && this.parked.has(tab)) {
      if (status.code !== undefined) this.emit('background:complete', status.code, status.seconds)
    } else this.emit('term:task', id, status, event === 'D')
  }

  // tmux 3.2a 的 capture-pane 以及 format 均不提供这两个模式，记在私有 pane 上。
  private trackModes(id: string, pane: string, payload: Buffer): void {
    const previous = this.modes.get(id) ?? 0
    const { mask, tail, keys, keysChanged, editor } = readModes(
      { mask: previous, tail: this.modeTail.get(id), keys: this.keys.get(pane) },
      payload,
      (event, code) => this.trackCommand(id, event, code)
    )
    if (tail) this.modeTail.set(id, tail)
    else this.modeTail.delete(id)
    if (editor) this.editors.add(id)
    if (keysChanged) {
      if (keys) this.keys.set(pane, keys)
      else this.keys.delete(pane)
      this.fire(`set-option -p -t ${pane} @tmgr_keys ${keys?.encode() ?? '0:0'}`)
    }
    if (mask !== previous) this.modes.set(id, mask)
    if ((mask & PERSISTED) !== (previous & PERSISTED)) {
      this.fire(`set-option -p -t ${pane} @tmgr_modes ${mask & PERSISTED}`)
    }
  }

  private onLine(line: string): void {
    if (process.env.TMUX_DEBUG) console.log('[tmux:rx]', line)
    // %begin/%end/%error 帧格式均为 "%xxx <time> <序号> <flag>"，序号配对：
    // 只有序号与队首命令 %begin 一致的 %end/%error 才是真实回执帧。回执块内的
    // 内容行不转义（spike 实测 pane 里的 "%end-FAKE" 原样出现），不配对会把
    // pane 内容里碰巧整行匹配的伪造帧当真，提前截断回执
    const frame = line.match(/^(%begin|%end|%error) (\d+) (\d+) (\d+)$/)
    const cur = this.pending[0]
    if (cur?.inBlock) {
      if (frame && frame[1] !== '%begin' && cur.seq === frame[3] && frame[4] === '1') {
        this.pending.shift()
        clearTimeout(cur.timer)
        if (frame[1] === '%end') cur.resolve(cur.lines)
        else cur.reject(new Error(line))
      } else if (!cur.expired) {
        // capture-pane 内容可以是任何文本，包括长得像控制事件的行。
        cur.lines.push(line)
      }
      return
    }
    if (frame) {
      // 连接握手也会发出 flag=0 的回执，它不对应 stdin 队列中的任何命令。
      if (cur && frame[1] === '%begin' && frame[4] === '1') {
        cur.inBlock = true
        cur.seq = frame[3]
      }
      return
    }
    if (line.startsWith('%window-close ') || line.startsWith('%unlinked-window-close ')) {
      // 两种事件同一语义：我们登记的 window 死了。%unlinked-window-close 指
      // 死亡发生在控制客户端未附着的 session 里（如 kill-session 清场连带、
      // 外部 tmux 操作）——不处理的话渲染层永远收不到退出通知，留下一个写不进
      // 也刷不出的永久空白标签
      const win = line.slice(line.indexOf(' ') + 1).trim()
      const id = this.windowToTerm.get(win)
      if (id && this.parked.has(id)) {
        // 后台里的进程自己结束了：从列表去掉，不给渲染层发「会话已退出」
        this.dropParked(id)
        this.emit('background:closed', id)
        return
      }
      if (id) {
        const tab = this.tabs.get(id)
        if (tab && tab.alive) {
          tab.alive = false
          // 分屏后 window 死 = 其全部 pane 一起退出（渲染层按 id 判定：首 pane
          // 保留[会话已退出]画面，其余 pane 即刻从布局除名）
          this.exitAllPanes(id, 0)
          this.cleanupTab(id)
        }
      } else if (!this.earlyWindowCloses.has(win)) {
        // 映射未建立（瞬逝命令的窗口先于回执关闭）：暂存，create() 补发退出。
        // 有界：未知窗口本就罕见，超限丢最旧
        if (this.earlyWindowCloses.size >= 32) {
          const oldest = this.earlyWindowCloses.values().next().value
          if (oldest !== undefined && oldest !== win) this.earlyWindowCloses.delete(oldest)
        }
        this.earlyWindowCloses.add(win)
      }
      return
    }
    if (line.startsWith('%layout-change ')) {
      // 布局变化（split/resize/pane 死亡塌缩）：schedulePaneSync 防抖合并后拿
      // list-panes 权威几何对账——tmux 3.2a 没有 pane 死亡通知，几何 diff 是
      // 唯一死亡检测通路
      const win = line.slice('%layout-change '.length).split(' ')[0]
      if (this.windowToTerm.has(win)) this.schedulePaneSync(win)
      return
    }
  }

  /** 发送一条控制命令。awaitReply=false 时仅排队占位（每个命令都会产生 %begin/%end 回执块）。 */
  private send(line: string, awaitReply = true, timeoutMs = CMD_TIMEOUT_MS, onEnd?: () => void): Promise<string[]> {
    return new Promise<string[]>((resolve, reject) => {
      if (!this.proc) {
        // 进程不在：等待型命令直接失败；火忘型命令没有回执块，不入队
        if (awaitReply) reject(new Error('tmux backend not running'))
        else resolve([])
        return
      }
      const timer = setTimeout(() => {
        // 只放弃等待，仍由该占位消费迟到的完整回执。再超时则关闭失步的
        // 控制连接、拒绝全部在途请求，绝不能把下一份数据猜给别的调用方。
        p.expired = true
        p.lines = []
        reject(new Error('tmux command timeout'))
        p.timer = setTimeout(() => this.reconnectClient(), CMD_TIMEOUT_MS)
      }, timeoutMs)
      if (process.env.TMUX_DEBUG) console.log('[tmux:tx]', line, '(pending:', this.pending.length + 1 + ')')
      const p: PendingCommand = {
        resolve: (lines) => {
          if (!p.expired) onEnd?.()
          resolve(lines)
        },
        reject,
        lines: [],
        inBlock: false,
        seq: '',
        timer
      }
      this.pending.push(p)
      this.proc?.stdin.write(line + '\n')
    })
  }

  /** 火忘型命令：tmux 对每条命令都会回执（%end 或 %error），超时/%error 的
      rejection 在此吞掉——后端状态由后续命令与 %window-close 事件校准，
      冒成 unhandledRejection 只会污染日志 */
  private fire(line: string): void {
    this.send(line, false).catch(() => undefined)
  }

  /** profile 命令/环境的 tmux 参数拼装（new-window 与 split-window 共用）。
      关键：shell-command 只取余下的【第一个】tmux token——argv 必须先各自
      shQuote 保住 shell 层词边界、join 成一条命令串，再整段经 tmuxToken 作为
      【一个】tmux 参数传入（spike 实测 tmux 双引号串原样交给 sh -c） */
  private profileArgs(profile: Profile): { envArgs: string; cmdToken: string } {
    const { shellIntegration, commandHistory } = this.shellSettings()
    // tmux 3.2a 偶尔只发 %window-close，来不及把短命令最后的 %output 送到控制端。
    // 仅插件的非交互命令在结束后短暂保留 PTY。实参按位置传递，保留命令退出码。
    const drain = profile.command && this.isPluginProfile(profile) &&
      (!IDLE_SHELL_CMDS.has(basename(profile.command)) || profile.args?.includes('-c'))
    if (shellIntegration || commandHistory) profile = interactiveProfile(profile)
    const argv = profile.command ? [profile.command, ...(profile.args ?? [])] : []
    if (drain) argv.unshift('/bin/sh', '-c', '"$@"; rc=$?; /bin/sleep 0.05; exit "$rc"', 'term-manager')
    const cmdline = argv.map(shQuote).join(' ')
    // 仅为用户明确启用的 Bash 会话提供默认标记，profile.env 与 rc 文件仍可覆盖。
    const markers: Record<string, string> = {}
    if ((shellIntegration || commandHistory) && basename(profile.command || '') === 'bash') {
      if (!process.env.PS0) markers.PS0 = '\\[\\e]133;C\\a\\]'
      if (!process.env.PROMPT_COMMAND) {
        markers.PROMPT_COMMAND = `printf '\\033]133;D;%d\\007' "$?"`
        if (commandHistory) {
          // 直接在提示符记录目录，防止 tmux 异步查询拿到下一次 cd 的结果。
          // 路径始终作为 %s 参数，包含控制字符则放弃，避免终止 OSC。
          markers.PROMPT_COMMAND += `; case "$PWD" in *[[:cntrl:]]*) printf '\\033]133;A\\007' ;; *) printf '\\033]133;A;tm-cwd=%s\\007' "$PWD" ;; esac`
          // B 标记提示符的结束。只追加一次零宽控制序列，保留用户的提示符和换行。
          const end = '\\[\\e]133;B\\a\\]'
          markers.PROMPT_COMMAND += `; case "$PS1" in *'${end}') ;; *) PS1+='${end}' ;; esac`
        } else markers.PROMPT_COMMAND += `; printf '\\033]133;A\\007'`
      }
    }
    const envArgs = Object.entries({ ...markers, COLORTERM: 'truecolor', ...profile.env })
      .map(([k, v]) => `-e ${tmuxToken(`${k}=${v}`)}`)
      .join(' ')
    return { envArgs, cmdToken: cmdline ? tmuxToken(cmdline) : '' }
  }

  snooze(id: string) {
    if (!this.paneRecords.has(id)) return
    this.sleeping.add(id)
    this.replayPending.add(id)
  }

  // 仅在资源监视器打开时取样。读取进程树的内存和 CPU 均值，不收集命令参数。
  async resources() {
    if (this.disconnected || !this.session) return []
    const [rows, sample] = await Promise.all([
      this.send(`list-panes -s -t ${this.session} -F '#{pane_id} #{pane_pid} #{pane_current_command}'`),
      resourceSnapshot()
    ])
    return rows.flatMap((row) => {
      const [pane, pid, ...name] = row.split(' ')
      const id = this.paneToTerm.get(pane)
      const rec = id && this.paneRecords.get(id)
      if (!rec || !id) return []
      const parked = this.parked.get(rec.tabId)
      return [{ id, tabId: rec.tabId, title: name.join(' '), parked: !!parked,
        bytes: this.traffic.get(pane) ?? 0, stats: sample([Number(pid)]) }]
    })
  }

  async protectPane(id: string, value: boolean) {
    const { rec, tab } = this.layoutTarget(id)
    rec.readOnly = value === true
    if (rec.readOnly) this.cancelInput(id)
    await this.syncPanes(tab.window)
  }

  paneProfile(id: string) { return this.paneRecords.get(id)?.profileId }

  private recordProfile(id: string, profileId: string) {
    const rec = this.paneRecords.get(id)
    if (!rec) return
    rec.profileId = profileId
    this.fire(`set-option -p -t ${rec.pane} @tmgr_profile ${Buffer.from(profileId).toString('base64url')}`)
  }

  namePane(id: string, name: string) {
    const rec = this.paneRecords.get(id)
    if (!rec || typeof name !== 'string' || name.length > 40) return
    rec.caption = name
    this.fire(`set-option -p -t ${rec.pane} @tmgr_caption "${Buffer.from(name).toString('base64url')}"`)
  }

  /** 注册 pane 三表 + 冲刷早于注册到达的 %output（create/splitPane/syncPanes 接管共用） */
  private registerPane(id: string, tabId: string, pane: string): void {
    this.paneRecords.set(id, { tabId, pane })
    this.paneToTerm.set(pane, id)
    const early = this.earlyOutputs.get(pane)
    if (early) {
      this.earlyOutputs.delete(pane)
      for (const p of early) this.emitOutput(pane, p)
    }
  }

  async create(profile: Profile, cwdOverride?: string): Promise<TermInfo> {
    if (this.disposed || this.resumeRetry) throw new Error(tr('连接中断，请先恢复原会话'))
    // 启动/附着和窗格对账完成后，才允许在目标会话上新建窗口。
    if (this.starting) await this.starting
    if (this.disposed || this.disconnected) throw new Error(tr('正在重连，请稍后新建'))
    if (!this.proc && this.parked.size) {
      // 旧后台无法确认已退出，不能把其 @N 编号带入全新服务器。
      throw new Error(tr('后台会话连接中断，请重新启动以恢复'))
    }
    if (!this.proc) await this.start()

    // 注意：不要在命令前加 `exec`（tmux 会经 /bin/sh -c "exec …" 包装执行，
    // 该 execvp 包装在受限环境/沙箱会被误杀导致 pane 秒退）；直接把命令 token
    // 交给 tmux（sh -c 直接执行），带参数时避免引号歧义即可
    const { envArgs, cmdToken } = this.profileArgs(profile)
    // cwdOverride 来自 CLI/文件管理器右键传入的目录，优先于 profile 自身的 cwd
    const cwd = cwdOverride || profile.cwd || os.homedir()
    const line =
      `new-window -d -P -F '#{pane_id} #{window_id}' -c ${tmuxToken(cwd)} ${envArgs} ${cmdToken}`.trim()
    const reply = await this.send(line)
    const ids = (reply[reply.length - 1] ?? '').trim().split(/\s+/)
    const pane = ids[0]
    const window = ids[1]
    if (!pane.startsWith('%') || !window.startsWith('@')) {
      throw new Error(`tmux: unexpected new-window reply: ${reply.join(' | ')}`)
    }

    const id = randomUUID()
    const info: TermInfo = {
      id,
      profileId: profile.id,
      title: cwdOverride ? basename(cwdOverride) : profile.name,
      color: profile.color
    }
    this.tabs.set(id, { info, window, alive: true })
    this.registerPane(id, id, pane)
    this.recordProfile(id, profile.id)
    this.windowToTerm.set(window, id)

    if (this.earlyWindowCloses.delete(window)) {
      // 窗口在回执前就已关闭（瞬逝命令）：按既有通知语义补发退出——渲染层的
      // 早期缓冲会保证顺序（数据先落、退出消息随后）
      const tab = this.tabs.get(id)
      if (tab) tab.alive = false
      this.exitAllPanes(id, 0)
      this.cleanupTab(id)
    }

    // 首个标签建成后后再关自动窗口（此时会话仍有窗口，服务器不会退出）
    if (!this.autoWindowKilled && this.autoWindow.startsWith('@')) {
      this.autoWindowKilled = true
      this.fire(`kill-window -t ${this.autoWindow}`)
    }
    void this.syncPanes(window)
    return info
  }

  /** 查询 termId 所在 pane 的实际工作目录（splitPane 同款探测：format 产物
      不带换行，CR/LF 一并拒收）。pane 不存在/探测失败 → null，回退由调用方定 */
  async paneCwdOf(termId: string): Promise<string | null> {
    const rec = this.paneRecords.get(termId)
    if (!rec) return null
    try {
      const r = await this.send(`display-message -p -t ${rec.pane} '#{pane_current_path}'`)
      const p = r.length === 1 ? r[0] : ''
      if (p && !p.includes('\n') && !p.includes('\r')) return p
    } catch {
      // 探测失败走调用方回退
    }
    return null
  }

  /**
   * 在 fromId 所在 pane 的右侧（h）或下方（v）分出新 pane：同 tab 的 profile
   * 命令，cwd 继承源 pane 的实际工作目录（tmux 经 /proc 探测的
   * pane_current_path，可能为空 → 回退 ~）。返回新 pane 的 termId。
   */
  async splitPane(tabId: string, fromId: string, dir: SplitDir, profile: Profile, override?: string): Promise<string> {
    if (this.disconnected) throw new Error(tr('连接中断，请先恢复原会话'))
    const tab = this.tabs.get(tabId)
    const from = this.paneRecords.get(fromId)
    if (!tab?.alive || !from || from.tabId !== tabId) throw new Error('split: source pane not alive')
    let cwd = override ?? ''
    if (!cwd) {
      try {
        const r = await this.send(`display-message -p -t ${from.pane} '#{pane_current_path}'`)
        const p = r.at(-1) ?? ''
        if (p && !/[\n\r]/.test(p)) cwd = p
      } catch {
        // 探测失败走默认目录
      }
    }
    const { envArgs, cmdToken } = this.profileArgs(profile)
    const line =
      `split-window -d ${dir === 'h' ? '-h ' : ''}-P -F '#{pane_id}' -t ${from.pane} -c ${tmuxToken(
        cwd || os.homedir()
      )} ${envArgs} ${cmdToken}`.trim()
    const reply = await this.send(line)
    const pane = (reply[reply.length - 1] ?? '').trim()
    if (!pane.startsWith('%')) {
      throw new Error(`tmux: unexpected split-window reply: ${reply.join(' | ')}`)
    }
    const id = randomUUID()
    this.registerPane(id, tabId, pane)
    this.recordProfile(id, profile.id)
    // tmux 侧 active 同步到新 pane（渲染层的焦点切换是本地行为，不依赖回执）
    this.fire(`select-pane -t ${pane}`)
    if (override !== undefined) await this.send(`select-layout -t ${tab.window} tiled`)
    void this.syncPanes(tab.window)
    return id
  }

  /** %layout-change 的防抖入口：合并连发事件，只对账最后一次 */
  private schedulePaneSync(window: string): void {
    const prev = this.paneSyncTimers.get(window)
    if (prev) clearTimeout(prev)
    this.paneSyncTimers.set(
      window,
      setTimeout(() => {
        this.paneSyncTimers.delete(window)
        void this.syncPanes(window)
      }, PANE_SYNC_DEBOUNCE_MS)
    )
  }

  /**
   * 拿 list-panes 的权威几何对账一个 window：未知 pane（外部 split、恢复流程的
   * 额外 pane）接管注册；消失的 pane 判定死亡（tmux 3.2a 控制模式无 pane 死亡
   * 通知，几何 diff 是唯一通路）发 term:exit；结果经 term:panes 推给渲染层。
   */
  private moving = new Set<string>()

  private async syncPanes(window: string, replayNew = false): Promise<void> {
    if (this.moving.has(window)) return
    const tabId = this.windowToTerm.get(window)
    const tab = tabId ? this.tabs.get(tabId) : undefined
    if (!tabId || (!tab?.alive && !this.parked.has(tabId))) return
    let rows: string[]
    try {
      // 末两位：window_zoomed_flag（window 级放大标志）+ pane_active——两者都为 1
      // 的 pane 即被放大者（tmux 只放大活跃 pane；zoomed pane 报满窗几何，其余
      // pane 保留原布局几何）
      rows = await this.send(
        `list-panes -t ${window} -F '#{pane_id} #{pane_left} #{pane_top} #{pane_width} #{pane_height} #{window_zoomed_flag} #{pane_active} p#{@tmgr_profile} c#{@tmgr_caption} k#{@tmgr_keys} m#{@tmgr_modes}'`
      )
    } catch {
      return // 服务器忙/将死：下次 %layout-change 再试
    }
    if (this.moving.has(window) || this.windowToTerm.get(window) !== tabId) return
    const parked = this.parked.has(tabId)
    const seen = new Set<string>()
    const geoms: PaneGeom[] = []
    for (const row of rows) {
      const m = row.trim().match(/^(%\d+) (\d+) (\d+) (\d+) (\d+) ([01]) ([01]) p([\w-]*) c([\w-]*) k([\d,:]*) m(\d*)$/)
      if (!m) continue
      const pane = m[1]
      seen.add(pane)
      let id = this.paneToTerm.get(pane)
      if (!id) {
        // 未登记的 pane：接管为新 termId（输出经渲染层 earlyData 缓冲兜底挂载竞态）
        id = randomUUID()
        if (replayNew && !parked) this.replayPending.add(id)
        this.registerPane(id, tabId, pane)
      }
      const rec = this.paneRecords.get(id)!
      if (!rec.profileId && m[8]) rec.profileId = Buffer.from(m[8], 'base64url').toString().slice(0, 256)
      if (rec.caption === undefined && m[9]) rec.caption = Buffer.from(m[9], 'base64url').toString().slice(0, 40)
      if (!this.keys.has(pane) && m[10]) this.keys.set(pane, new KeyModes(m[10]))
      if (!this.modes.has(id) && m[11]) this.modes.set(id, Number(m[11]) & PERSISTED)
      geoms.push({
        id, profileId: rec.profileId, readOnly: rec.readOnly, caption: rec.caption,
        x: Number(m[2]),
        y: Number(m[3]),
        cols: Number(m[4]),
        rows: Number(m[5]),
        active: m[7] === '1',
        zoomed: m[6] === '1' && m[7] === '1' || undefined
      })
    }
    for (const [pid, rec] of [...this.paneRecords]) {
      if (rec.tabId === tabId && !seen.has(rec.pane)) {
        // 后台标签的 pane 死亡只收内部记录，不往已经卸掉的前台推退出
        if (!parked) this.emit('term:exit', pid, 0)
        this.cleanupPane(pid)
      }
    }
    if (parked) return
    geoms.sort((a, b) => a.y - b.y || a.x - b.x)
    this.emit('term:panes', tabId, geoms)
  }

  /**
   * tmux 在 automatic-rename 时会把自家标题序列 \ek<名>\e\\ 混进 pane 输出流
   * （如 ssh 时窗口名变成 "oem@1.2.3.4"）。xterm.js 不认识 \ek，会把负载当普通
   * 文本打印——正好落在 MOTD 第一行前，出现"ssh 后多出一串主机名"。
   * 这里把它转成等价的 OSC 2 序列：xterm 触发标题事件而非打印，标签名还能跟随。
   * 序列可能被 tmux 按 write 边界拆到多个 %output 事件里，需按 pane 留存残片。
   */
  private convertTmuxTitle(pane: string, data: string): string {
    const held = this.titleHold.get(pane)
    if (!held && !data.includes('\x1b')) return data
    if (held) this.titleHold.delete(pane)
    const buf = held ? held + data : data
    let out = ''
    let pos = 0
    for (;;) {
      const start = buf.indexOf('\x1bk', pos)
      if (start < 0) {
        // 起始符本身也可能拆在 ESC 与 k 之间。
        if (buf.endsWith('\x1b')) {
          this.titleHold.set(pane, '\x1b')
          return out + buf.slice(pos, -1)
        }
        return out + buf.slice(pos)
      }
      out += buf.slice(pos, start)
      let end = start + 2
      while (end < buf.length && end - start <= 4096 && buf.charCodeAt(end) >= 32) end++
      if (end - start <= 4096 && buf.startsWith('\x1b\\', end)) {
        out += '\x1b]2;' + buf.slice(start + 2, end) + '\x1b\\'
        pos = end + 2
      } else if (end - start <= 4096 && (end === buf.length || buf.slice(end) === '\x1b')) {
        this.titleHold.set(pane, buf.slice(start))
        return out
      } else {
        // 控制字符或过长的标题视为损坏，保留正文，重新解析后面的转义。
        out += buf.slice(start, end)
        pos = end
      }
    }
  }

  write(id: string, data: string | Uint8Array): void {
    if (this.recovering) return
    // id 是 pane 级 termId；tab 存活才能写
    const rec = this.paneRecords.get(id)
    if (!rec || rec.readOnly || !this.tabs.get(rec.tabId)?.alive) return
    const acc = this.inputBuffers.get(id) ?? []
    acc.push(typeof data === 'string' ? Buffer.from(data) : data)
    this.inputBuffers.set(id, acc)
    if (acc.length !== 1) return
    // Drain interactive input at the end of this turn. An invalidated batch must
    // never flush a new batch created for the same pane after a mode change.
    if (data.length < 128) {
      queueMicrotask(() => {
        if (this.inputBuffers.get(id) === acc) this.flushInput(id)
      })
    } else {
      this.inputTimers.set(id, setTimeout(() => this.flushInput(id), PASTE_DEBOUNCE_MS))
    }
  }

  private cancelInput(id: string): void {
    clearTimeout(this.inputTimers.get(id))
    this.inputTimers.delete(id)
    this.inputBuffers.delete(id)
  }

  private flushInput(id: string): void {
    this.inputTimers.delete(id)
    const rec = this.paneRecords.get(id)
    const data = this.inputBuffers.get(id)
    this.inputBuffers.delete(id)
    if (!rec || rec.readOnly || this.recovering || !this.tabs.get(rec.tabId)?.alive || !data?.length) return
    // Ctrl+J (LF)、Enter (CR) 和传统鼠标的高位坐标都要按原字节送入 PTY。
    // 文本粘贴的换行归一化在渲染层输入源完成。
    const bytes = data.length === 1 && Buffer.isBuffer(data[0]) ? data[0] : Buffer.concat(data)
    // 一次粘贴复用一个分块，避免为每个字节分配正则匹配项和短字符串。
    const encoded = Buffer.allocUnsafe(Math.min(bytes.length, FLUSH_CHUNK) * 4)
    const words = bytes.length >= 128 ? new Uint32Array(encoded.buffer, encoded.byteOffset, encoded.length / 4) : undefined
    for (let i = 0; i < bytes.length; i += FLUSH_CHUNK) {
      let n = 0
      const end = Math.min(bytes.length, i + FLUSH_CHUNK)
      // -H 每个字节是一个 tmux 参数。长块改用一个 -l 参数，内容全部编码成
      // 固定三位八进制，避免命令分隔、引号和变量展开。NUL 会截断字符串，仍用 -H。
      if (words && end - i >= 128 && !bytes.subarray(i, end).includes(0)) {
        for (let j = i; j < end; j++) words[j - i] = OCTAL_WORDS[bytes[j]]
        n = (end - i) * 4
        this.fire('send-keys -t ' + rec.pane + ' -l -- "' + encoded.toString('ascii', 0, n) + '"')
      } else {
        for (let j = i; j < end; j++) {
          encoded[n++] = 32
          encoded[n++] = HEX_DIGITS[bytes[j] >> 4]
          encoded[n++] = HEX_DIGITS[bytes[j] & 15]
        }
        this.fire('send-keys -t ' + rec.pane + ' -H' + encoded.toString('ascii', 0, n))
      }
    }
  }

  /** window 总尺寸（渲染层布局容器上报；id 可以是该 window 任意 pane 的 termId） */
  resize(id: string, cols: number, rows: number): void {
    const rec = this.paneRecords.get(id)
    const tab = this.tabs.get(rec?.tabId ?? id)
    // NaN 会穿过 `<= 0` 比较（NaN <= 0 为 false）直进命令行，钳在入口
    const c = Math.round(cols)
    const r = Math.round(rows)
    if (!tab?.alive || !Number.isFinite(c) || !Number.isFinite(r) || c <= 0 || r <= 0) return
    const prev = this.resizeTimers.get(id)
    if (prev) clearTimeout(prev)
    this.resizeTimers.set(
      id,
      setTimeout(() => {
        this.resizeTimers.delete(id)
        if (tab.alive) this.fire(`resize-window -t ${tab.window} -x ${c} -y ${r}`)
      }, RESIZE_DEBOUNCE_MS)
    )
  }

  /** pane 级尺寸（分隔条把手拖拽落点）：resize-pane 压缩/扩张邻居，window 总尺寸不变 */
  resizePane(id: string, cols: number, rows: number): void {
    const rec = this.paneRecords.get(id)
    const tab = rec ? this.tabs.get(rec.tabId) : undefined
    const c = Math.round(cols)
    const r = Math.round(rows)
    if (!tab?.alive || !Number.isFinite(c) || !Number.isFinite(r) || c <= 0 || r <= 0) return
    const prev = this.paneResizeTimers.get(id)
    if (prev) clearTimeout(prev)
    this.paneResizeTimers.set(
      id,
      setTimeout(() => {
        this.paneResizeTimers.delete(id)
        if (tab.alive) void this.rememberLayout(tab).then(() => {
          if (rec && tab.alive && rec === this.paneRecords.get(id)) this.fire(`resize-pane -t ${rec.pane} -x ${c} -y ${r}`)
        }).catch(() => {})
      }, RESIZE_DEBOUNCE_MS)
    )
  }

  /** 同步 tmux 侧 active pane（点击/键盘导航后调用，外部 attach 时焦点语义一致） */
  selectPane(id: string): void {
    const rec = this.paneRecords.get(id)
    if (!rec) return
    this.fire(`select-pane -t ${rec.pane}`)
  }

  /**
   * 放大/还原 pane（resize-pane -Z 的 toggle 语义）：zoom 态存于 tmux 侧
   * （会话保持下随 server 存活，恢复免费）。先 select 再 -Z，保证放大的正是
   * 目标 pane（tmux 只放大活跃 pane）；toggle 由 tmux 承担。zoom 中 select/
   * split/kill 其它 pane 时 tmux 自动退出放大（实测 3.2a），无需在此特判。
   * 控制模式连接上的命令顺序执行，紧随其后的 list-panes 必见 zoom 后的几何
   */
  zoomPane(id: string): void {
    const rec = this.paneRecords.get(id)
    const tab = rec ? this.tabs.get(rec.tabId) : undefined
    if (!rec || !tab?.alive) return
    this.fire(`select-pane -t ${rec.pane}`)
    this.fire(`resize-pane -t ${rec.pane} -Z`)
    void this.syncPanes(tab.window)
  }

  private layoutTarget(id: string) {
    const rec = this.paneRecords.get(id)
    const tab = rec && this.tabs.get(rec.tabId)
    if (!rec || !tab?.alive || this.disconnected || !this.proc) throw Error(tr('无法操作已关闭或断线的分屏'))
    return { rec, tab }
  }

  // tmux 保留 PTY 和历史。新建渲染端 ID，避免首 pane 的 ID 同时指向旧标签。
  async transferPane(from: string, to?: string) {
    const { rec, tab } = this.layoutTarget(from)
    const target = to ? this.layoutTarget(to) : undefined
    const source = tab.window
    const single = ![...this.paneRecords.values()].some((p) => p.tabId === rec.tabId && p !== rec)
    if (target?.tab === tab || (single && !target)) throw Error(tr('请选择不同的目标标签或拆出一个分屏'))
    const windows = target ? [source, target.tab.window] : [source]
    if (windows.some((w) => this.moving.has(w))) throw Error(tr('正在移动分屏，请稍后重试'))
    windows.forEach((w) => this.moving.add(w))
    // 合并最后一个 pane 时 %window-close 可能先于命令回执到达。
    if (single) this.windowToTerm.delete(source)
    let moved = false
    try {
      const reply = await this.send(target
        ? 'join-pane -d -h -s ' + rec.pane + ' -t ' + target.rec.pane
        : "break-pane -d -P -F '#{window_id}' -s " + rec.pane)
      const window = target?.tab.window ?? reply.at(-1)?.trim() ?? ''
      if (!/^@\d+$/.test(window) || (target && !target.tab.alive)) throw Error(tr('目标窗口已关闭'))
      const id = randomUUID()
      const dest = target?.rec.tabId ?? id
      const created = target ? undefined : { ...tab.info, id, pinned: false, groupId: undefined,
        profileId: rec.profileId ?? tab.info.profileId }
      const status = this.tasks.get(from)
      const modes = this.modes.get(from)
      const tail = this.modeTail.get(from)
      const editor = this.editors.has(from)
      clearTimeout(this.inputTimers.get(from))
      this.flushInput(from)
      // 保留原 tmux pane 的统计和键盘模式，新的视图会重新取屏。
      this.paneRecords.delete(from)
      this.cleanupPane(from)
      if (created) this.adopt(created, rec.pane, window)
      else {
        this.replayPending.add(id)
        this.registerPane(id, dest, rec.pane)
      }
      Object.assign(this.paneRecords.get(id)!, { profileId: rec.profileId, readOnly: rec.readOnly, caption: rec.caption })
      if (status) this.tasks.set(id, status)
      if (tail) this.modeTail.set(id, tail)
      if (editor) this.editors.add(id)
      if (modes !== undefined) this.modes.set(id, modes)
      if (single) this.cleanupTab(rec.tabId)
      moved = true
      this.selectPane(id)
      if (created) windows.push(window)
      return { id, dest, created, removed: single ? rec.tabId : undefined }
    } finally {
      if (single && !moved) this.windowToTerm.set(source, rec.tabId)
      windows.forEach((w) => this.moving.delete(w))
      for (const win of windows) {
        if (this.earlyWindowCloses.delete(win) && this.windowToTerm.has(win)) this.onLine('%window-close ' + win)
      }
      await Promise.all(windows.map((w) => this.syncPanes(w)))
    }
  }

  async swapPanes(from: string, to: string): Promise<void> {
    const { rec, tab } = this.layoutTarget(from)
    const target = this.layoutTarget(to)
    if (from === to || tab !== target.tab) throw Error(tr('只能交换同一标签内的两个分屏'))
    await this.send(`swap-pane -d -s ${rec.pane} -t ${target.rec.pane}`)
    await this.send(`select-pane -t ${rec.pane}`)
    await this.syncPanes(tab.window)
  }

  private async rememberLayout(tab: Tab) {
    const [layout] = await this.send(`display-message -p -t ${tab.window} '#{window_layout}'`)
    if (layout && tab.alive) this.undoLayouts.set(tab.window, layout)
  }

  async arrangePanes(id: string, layout: string): Promise<void> {
    const { tab } = this.layoutTarget(id)
    for (const [pid, rec] of this.paneRecords) if (rec.tabId === tab.info.id) {
      clearTimeout(this.paneResizeTimers.get(pid))
      this.paneResizeTimers.delete(pid)
    }
    if (layout === 'undo') {
      const last = this.undoLayouts.get(tab.window)
      if (!last) throw Error(tr('尚无可撤销的布局调整'))
      await this.restoreLayout(tab.info.id, last)
      this.undoLayouts.delete(tab.window)
      return
    }
    if (!['tiled', 'even-horizontal', 'even-vertical', 'main-vertical', 'main-horizontal'].includes(layout)) throw Error(tr('未知分屏布局'))
    await this.rememberLayout(tab)
    await this.send(`select-layout -t ${tab.window} ${layout}`)
    await this.syncPanes(tab.window)
  }

  /** 关闭单个 pane；window 里只剩它时降级为关闭整个标签（tmux 同款语义） */
  killPane(id: string): void {
    if (this.disconnected) return
    const rec = this.paneRecords.get(id)
    if (!rec) return
    const tab = this.tabs.get(rec.tabId)
    if (!tab?.alive) return
    let count = 0
    for (const r of this.paneRecords.values()) if (r.tabId === rec.tabId) count++
    if (count <= 1) {
      this.kill(rec.tabId)
      return
    }
    this.fire(`kill-pane -t ${rec.pane}`)
    // 立即通知（%layout-change 的后续对账此时已见不到该 pane，天然幂等）
    this.emit('term:exit', id, 0)
    this.cleanupPane(id)
  }

  kill(id: string, opts?: { silent?: boolean }): void {
    if (this.disconnected) return
    const tab = this.tabs.get(id)
    if (!tab?.alive) return
    tab.alive = false
    this.fire(`kill-window -t ${tab.window}`)
    // silent：调用方自己把标签从界面拿掉（只关空闲标签），不要再画「会话已退出」
    if (opts?.silent) this.dropPanes(id)
    else this.exitAllPanes(id, 0)
    this.cleanupTab(id)
  }

  /** 前台标签是否符合移到后台：任一 pane 前台不是空闲 shell，或 shell 仍有活子进程。
      探测失败当作忙碌（宁可多问一句，不可把还在跑的程序直接杀掉） */
  async tabBusy(id: string): Promise<boolean> {
    const tab = this.tabs.get(id)
    if (!tab?.alive) return false
    return this.windowBusy(tab.window)
  }

  /** 前台标签按是否在跑分成两组。探测失败的窗口归到 busy */
  async classifyForeground(): Promise<{ busy: string[]; idle: string[] }> {
    const busy: string[] = []
    const idle: string[] = []
    for (const [id, tab] of this.tabs) {
      if (!tab.alive) continue
      if (await this.windowBusy(tab.window)) busy.push(id)
      else idle.push(id)
    }
    return { busy, idle }
  }

  backgroundCount(): number {
    return this.parked.size
  }

  /** 落盘用的后台标签快照（含分组，供前台把组剪掉后仍能写回 sessions.json） */
  backgroundSnapshot(): Array<{ tab: SessionTab; group?: TabGroup }> {
    const out: Array<{ tab: SessionTab; group?: TabGroup }> = []
    for (const p of this.parked.values()) {
      out.push({
        tab: {
          id: p.info.id,
          profileId: p.info.profileId,
          title: p.info.title,
          color: p.info.color,
          pinned: p.info.pinned,
          groupId: p.info.groupId,
          renamed: p.renamed,
          windowId: p.window
        },
        group: p.group
      })
    }
    return out
  }

  /** 前台标签移入后台。patch 来自渲染层刚上报的标题/固定/分组，覆盖创建时的旧 info */
  park(
    id: string,
    patch: {
      title?: string
      color?: string
      pinned?: boolean
      groupId?: string
      renamed: boolean
      group?: TabGroup
    }
  ): boolean {
    const tab = this.tabs.get(id)
    if (this.disconnected || !tab?.alive || this.parked.has(id)) return false
    const info: TermInfo = { ...tab.info }
    if (patch.title) info.title = patch.title
    if (patch.color !== undefined) info.color = patch.color
    if (patch.pinned) {
      info.pinned = true
      info.groupId = undefined
    } else {
      info.pinned = patch.pinned
      if (patch.groupId !== undefined) info.groupId = patch.groupId
    }
    for (const [pid, rec] of this.paneRecords) {
      if (rec.tabId === id) this.cancelInput(pid)
    }
    this.parked.set(id, { info, window: tab.window, renamed: patch.renamed, group: patch.group })
    this.tabs.delete(id)
    return true
  }

  /** 一个后台标签拉回前台。回放标记先于 sync，避免恢复瞬间的输出和快照重复 */
  async unpark(id: string): Promise<UnparkedTab | null> {
    if (this.disconnected) return null
    const p = this.parked.get(id)
    if (!p) return null
    this.parked.delete(id)
    this.tabs.set(id, { info: p.info, window: p.window, alive: true })
    this.windowToTerm.set(p.window, id)
    for (const [pid, rec] of this.paneRecords) {
      if (rec.tabId === id) this.replayPending.add(pid)
    }
    await this.syncPanes(p.window, true)
    return { tab: { ...p.info }, renamed: p.renamed, group: p.group }
  }

  async unparkAll(): Promise<UnparkedTab[]> {
    const ids = [...this.parked.keys()]
    const out: UnparkedTab[] = []
    for (const id of ids) {
      const item = await this.unpark(id)
      if (item) out.push(item)
    }
    return out
  }

  /** 结束后台里的一个终端（用户在列表里点「结束」） */
  killParked(id: string): void {
    if (this.disconnected) return
    const p = this.parked.get(id)
    if (!p) return
    this.fire(`kill-window -t ${p.window}`)
    this.dropParked(id)
  }

  /** 列表展示：活动 pane 的命令与工作目录。空闲 shell 但仍有子进程时注明 */
  async listBackground(resources = false): Promise<BackgroundTerm[]> {
    if (!this.parked.size) return []
    const out: BackgroundTerm[] = []
    const [rows, sample] = await Promise.all([
      this.session ? this.send(
        "list-panes -s -t " + this.session + " -F '#{window_id} #{pane_active} #{pane_pid} #{pane_current_command}\t#{pane_current_path}'"
      ).catch(() => []) : [],
      resources ? resourceSnapshot() : undefined
    ])
    const info = new Map<string, { command: string; cwd: string; roots: number[] }>()
    for (const row of rows) {
      const match = row.match(/^(@\d+) ([01]) (\d+) ([^\t]*)\t(.*)$/)
      if (!match) continue
      const [, window, active, pid, cmd, path] = match
      const item = info.get(window) ?? { command: '…', cwd: '', roots: [] }
      item.roots.push(Number(pid))
      if (active === '1') {
        item.command = IDLE_SHELL_CMDS.has(cmd) && shellHasLiveChildren(pid) ? tr('{0}（有后台任务）', cmd) : cmd || '…'
        item.cwd = path
      }
      info.set(window, item)
    }
    for (const p of this.parked.values()) {
      const { command, cwd, roots } = info.get(p.window) ?? { command: '…', cwd: '', roots: [] }
      const tasks: CommandStatus[] = []
      for (const [id, task] of this.tasks) {
        if (this.paneRecords.get(id)?.tabId === p.info.id) tasks.push(task)
      }
      out.push({ id: p.info.id, title: p.info.title || tr('会话'), command, cwd, tasks, resources: sample?.(roots) })
    }
    return out
  }

  /** 收掉后台标签的全部内部记录（进程已死或被用户结束） */
  private dropParked(id: string): void {
    const p = this.parked.get(id)
    if (!p) return
    this.parked.delete(id)
    this.dropPanes(id)
    this.windowToTerm.delete(p.window)
    const st = this.paneSyncTimers.get(p.window)
    if (st) clearTimeout(st)
    this.paneSyncTimers.delete(p.window)
  }

  /** 卸掉一个标签的 pane 记录，不向渲染层发退出（调用方已经把标签从界面移除） */
  private dropPanes(id: string): void {
    for (const [pid, rec] of [...this.paneRecords]) {
      if (rec.tabId === id) this.cleanupPane(pid)
    }
  }

  /** 一个 window 是否还有程序在跑。读不到一律当忙碌 */
  // 以 tmux 顺序返回，工作区按这个顺序还原各窗格的目录。
  async paneIndex(compact = false): Promise<PaneSummary[]> {
    if (!this.proc || this.disposed || this.recovering || !this.session) return []
    // 进程状态轮询不需要路径和布局。window_layout 在每个分屏重复，拆分多时开销呈平方增长。
    const format = compact ? '#{pane_id} #{pane_active} - #{pane_current_command}\t'
      : '#{pane_id} #{pane_active} #{window_layout} #{pane_current_command}\t#{pane_current_path}'
    const rows = await this.send(`list-panes -s -t ${this.session} -F '${format}'`).catch(() => [])
    const result: PaneSummary[] = []
    for (const row of rows) {
      const match = row.match(/^(%\d+) ([01]) (\S+) ([^\t]*)\t(.*)$/)
      if (!match) continue
      const [, pane, active, layout, command, cwd] = match
      const id = this.paneToTerm.get(pane)
      const rec = id && this.paneRecords.get(id)
      if (!rec || !id) continue
      if (compact && this.parked.has(rec.tabId)) continue
      result.push({ id, tabId: rec.tabId, profileId: rec.profileId, command, cwd, layout, active: active === '1',
        parked: this.parked.has(rec.tabId), running: this.foregroundBusy(id, command) })
    }
    return result
  }

  async backgroundRows(id: string): Promise<string[]> {
    const rec = this.paneRecords.get(id)
    if (this.disconnected || !rec || !this.parked.has(rec.tabId)) return []
    const lines = await this.send(`capture-pane -p -J -S -500 -t ${rec.pane}`).catch(() => [])
    return lines.slice(-500).map((s) => s.slice(0, 4096).trimEnd())
  }

  async restoreLayout(id: string, layout: string): Promise<void> {
    const tab = this.tabs.get(id)
    if (!tab || typeof layout !== 'string' || layout.length > 8192 ||
      !/^[0-9a-f]{4},[\d,x{}\[\]]+$/.test(layout)) throw new Error(tr('工作区布局无效'))
    await this.send(`select-layout -t ${tab.window} ${tmuxToken(layout)}`)
    await this.syncPanes(tab.window)
  }

  async paneBusy(id: string): Promise<boolean> {
    const rec = this.paneRecords.get(id)
    return !rec || this.windowBusy(rec.pane, true)
  }

  private foregroundBusy(id: string, command: string) {
    const mode = this.modes.get(id) ?? 0
    return !IDLE_SHELL_CMDS.has(command) || !!this.tasks.get(id)?.started ||
      !!(mode & ALTERNATE) || (this.editors.has(id) && !(mode & PASTE) && !this.tasks.has(id))
  }

  // 与关闭保护分开。后台作业不占据命令行，但关闭窗口会终止它们。
  async canInsert(id: string): Promise<boolean> {
    const rec = this.paneRecords.get(id)
    if (!rec || rec.readOnly || !this.tabs.get(rec.tabId)?.alive || this.disconnected) return false
    const rows = await this.send(`display-message -p -t ${rec.pane} '#{pane_dead} #{pane_in_mode} #{alternate_on} #{pane_current_command}'`).catch(() => [])
    const command = rows[0]?.match(/^0 0 0 (\S+)$/)?.[1]
    return !!command && !this.disconnected && rec === this.paneRecords.get(id) &&
      !rec.readOnly && !!this.tabs.get(rec.tabId)?.alive &&
      !this.foregroundBusy(id, command) && (!!((this.modes.get(id) ?? 0) & PASTE) || this.tasks.has(id))
  }

  private async windowBusy(win: string, single = false): Promise<boolean> {
    let panes: string[]
    try {
      panes = await this.send(
        (single ? 'display-message -p -t ' + win : 'list-panes -t ' + win + ' -F') +
        " '#{pane_dead} #{pane_current_command} #{pane_pid} #{pane_id}'"
      )
    } catch {
      return true
    }
    if (!panes.length) return true
    for (const p of panes) {
      const m = p.trim().match(/^([01]) (\S+) (\d+) (%\d+)$/)
      if (!m) return true
      if (m[1] === '1') continue
      const id = this.paneToTerm.get(m[4])
      if ((id ? this.foregroundBusy(id, m[2]) : !IDLE_SHELL_CMDS.has(m[2])) || shellHasLiveChildren(m[3])) return true
    }
    return false
  }

  /**
   * 回收空闲终端：遍历当前会话全部 window，所有 pane 都「空闲」（空提示符的
   shell：前台是 shell 本体且无活子进程）的 window 直接 kill-window——PTY、
   shell 及其后台子进程随 tmux 一并终结。有程序或命令在执行（前台非 shell
   命令，或 shell 挂着后台任务/挂起作业）的 window 保留，返回保留数。
   供退出保留路径调用（空闲即彻底回收，忙碌才留在 tmux 上等下次附着恢复）。
   探测失败一律保守保留（宁可多留，不可误杀用户的程序）。
   */
  async pruneIdleWindows(): Promise<number> {
    if (!this.proc || !this.session) return 0
    let wins: string[]
    try {
      wins = await this.send(`list-windows -t ${this.session} -F '#{window_id}'`)
    } catch {
      return this.windowIds().size // 服务器无响应：不裁，按账面现状返回
    }
    const busyWins = new Set<string>()
    for (const w of wins) {
      const win = w.trim()
      if (!win.startsWith('@')) continue
      if (await this.windowBusy(win)) busyWins.add(win)
    }
    for (const w of wins) {
      const win = w.trim()
      if (!win.startsWith('@') || busyWins.has(win)) continue
      try {
        // 等回执再裁下一个：后续的落盘对账（windowIds）与 kill-session 不竞态
        await this.send(`kill-window -t ${win}`)
      } catch {
        // 窗口恰好已被外部关闭：继续
      }
      for (const [id, t] of [...this.tabs]) {
        if (t.window === win) {
          t.alive = false
          this.exitAllPanes(id, 0) // 渲染层即时收到退出（标签转「会话已退出」态）
          this.cleanupTab(id)
        }
      }
    }
    return busyWins.size
  }

  /** pane 级状态清理（退出/死亡后：解码器、标题残片、暂存、输入/resize 防抖） */
  private cleanupPane(id: string): void {
    const rec = this.paneRecords.get(id)
    if (rec) {
      this.paneToTerm.delete(rec.pane)
      this.traffic.delete(rec.pane)
      this.keys.delete(rec.pane)
      this.titleHold.delete(rec.pane)
      this.paneDecoders.delete(rec.pane)
      // 标记已走：此 pane 之后的迟到 %output 直接丢弃，不再进早期暂存
      this.gonePanes.add(rec.pane)
      this.earlyOutputs.delete(rec.pane)
      if (this.gonePanes.size > 1024) this.gonePanes.clear()
      this.paneRecords.delete(id)
    }
    this.sleeping.delete(id)
    this.replayPending.delete(id)
    this.modeTail.delete(id)
    this.tasks.delete(id)
    this.editors.delete(id)
    this.modes.delete(id)
    this.replayTail.delete(id)
    this.cancelInput(id)
    const r = this.resizeTimers.get(id)
    if (r) clearTimeout(r)
    this.resizeTimers.delete(id)
    const pr = this.paneResizeTimers.get(id)
    if (pr) clearTimeout(pr)
    this.paneResizeTimers.delete(id)
  }

  /** tab 级收尾（window 消亡/显式关闭）：pane 级已由 exitAllPanes 清过，这里兜底 */
  private cleanupTab(id: string): void {
    const previous = this.tabs.get(id)
    if (previous) this.undoLayouts.delete(previous.window)
    for (const [pid, rec] of [...this.paneRecords]) {
      if (rec.tabId === id) this.cleanupPane(pid)
    }
    const tab = this.tabs.get(id)
    if (tab) {
      this.windowToTerm.delete(tab.window)
      const st = this.paneSyncTimers.get(tab.window)
      if (st) clearTimeout(st)
      this.paneSyncTimers.delete(tab.window)
    }
    this.tabs.delete(id)
  }

  /**
   * 终结后端。keep=true 为会话保持退出：只断开 control client（detach），
   * 不 kill-session——tmux 服务器与其上的 shell 继续存活，下次启动附着恢复；
   * 默认 keep=false 沿用原语义（终结会话，服务器随之退出并移除 socket）。
   */
  async dispose(opts: { keep?: boolean } = {}): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.resumeRetry?.()
    if (this.proc && this.session && !opts.keep && !this.disconnected) {
      try {
        await this.send(`kill-session -t ${this.session}`)
      } catch {
        // 会话可能已退出
      }
    }
    this.proc?.stdin.end()
    const p = this.proc
    if (p) {
      const timer = setTimeout(() => p.kill(), 1500)
      p.once('exit', () => clearTimeout(timer))
    }
  }
}
