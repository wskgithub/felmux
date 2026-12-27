import { app, BrowserWindow } from 'electron'

export const delay = (ms: number) => new Promise<void>((r) => void setTimeout(r, ms))

export function snapshotMetrics(): { cpuPercent: number; memMb: number; processes: number } {
  const ms = app.getAppMetrics()
  let cpu = 0
  let memKb = 0
  for (const m of ms) {
    cpu += m.cpu?.percentCPUUsage ?? 0
    memKb += m.memory?.workingSetSize ?? 0
  }
  return {
    cpuPercent: Math.round(cpu * 10) / 10,
    memMb: Math.round(memKb / 102.4) / 10,
    processes: ms.length
  }
}

export function argvFlag(name: string): string | undefined {
  const a = process.argv.find((x) => x.startsWith(name + '='))
  return a ? a.split('=').slice(1).join('=') : undefined
}

export async function waitUntil(
  fn: () => Promise<boolean> | boolean,
  timeoutMs: number,
  intervalMs = 400
): Promise<boolean> {
  const end = Date.now() + timeoutMs
  while (Date.now() < end) {
    if (await fn()) return true
    await delay(intervalMs)
  }
  return (await fn()) as boolean
}

export async function typeChars(win: BrowserWindow, text: string): Promise<void> {
  for (const ch of text) {
    // keyDown 事件本身不携带字符文本（sendInputEvent 的 keyDown 只映射键位），
    // 需补一个 char 事件才会产生输入；xterm 对两者各走 keydown/insert 路径，各一次
    win.webContents.sendInputEvent({ type: 'keyDown', keyCode: ch })
    win.webContents.sendInputEvent({ type: 'char', keyCode: ch })
    win.webContents.sendInputEvent({ type: 'keyUp', keyCode: ch })
  }
}

const ARROW_VK: Record<string, number> = { ArrowLeft: 37, ArrowUp: 38, ArrowRight: 39, ArrowDown: 40 }

export async function pressKey(
  win: BrowserWindow,
  keyCode: string,
  modifiers: ('ctrl' | 'shift' | 'alt')[] = []
): Promise<void> {
  const vk = ARROW_VK[keyCode]
  if (vk) {
    // Electron 的 sendInputEvent 会吞掉方向键的 key/code/keyCode。
    const debug = win.webContents.debugger
    if (!debug.isAttached()) debug.attach('1.3')
    const mask =
      (modifiers.includes('alt') ? 1 : 0) |
      (modifiers.includes('ctrl') ? 2 : 0) |
      (modifiers.includes('shift') ? 8 : 0)
    for (const type of ['keyDown', 'keyUp']) {
      await debug.sendCommand('Input.dispatchKeyEvent', {
        type,
        modifiers: type === 'keyDown' ? mask : 0,
        code: keyCode,
        key: keyCode,
        windowsVirtualKeyCode: vk,
        nativeVirtualKeyCode: vk
      })
    }
    return
  }
  win.webContents.sendInputEvent({ type: 'keyDown', keyCode, modifiers })
  win.webContents.sendInputEvent({ type: 'keyUp', keyCode, modifiers })
}

// sendInputEvent 在无头环境不一定命中终端，直接派发到可见的 xterm。
export async function wheel(win: BrowserWindow, deltaY: number): Promise<void> {
  await win.webContents.executeJavaScript(`(() => {
    const screen = [...document.querySelectorAll('.xterm-screen')].find(el => el.offsetWidth)
    const { x, y } = screen.getBoundingClientRect()
    screen.dispatchEvent(new WheelEvent('wheel', {
      bubbles: true, cancelable: true, clientX: x + 40, clientY: y + 40, deltaY: ${deltaY}
    }))
  })()`)
}

export function argvHas(name: string): boolean {
  return process.argv.includes(name)
}

// Read the actual visible terminal canvas, not the adapter inventory.
// ANGLE may use software even when the system has a physical GPU.
export async function terminalRenderer(win: BrowserWindow): Promise<string> {
  return win.webContents.executeJavaScript(`(() => {
    const canvas = [...document.querySelectorAll('.xterm-screen canvas:not(.xterm-link-layer)')]
      .find(c => c.offsetWidth > 0)
    const gl = canvas?.getContext('webgl2')
    const info = gl?.getExtension('WEBGL_debug_renderer_info')
    return info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : ''
  })()`)
}

export function hardwareMatches(renderer: string, expected: string): boolean {
  return (
    !!expected &&
    !/swiftshader|llvmpipe|softpipe/i.test(renderer) &&
    renderer.toLowerCase().includes(expected.toLowerCase())
  )
}
