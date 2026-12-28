import type { KeyModes } from '../../shared/keyModes'

// tmux 坐标从 0 开始，CUP 从 1 开始。未保存光标时 tmux 会返回 UINT_MAX。
function cursorPosition(y: string, x: string): string {
  return /^\d{1,6}$/.test(y) && /^\d{1,6}$/.test(x)
    ? `\x1b[${Number(y) + 1};${Number(x) + 1}H`
    : ''
}

// 把 tmux 的两个缓冲区还原为一次性写入 xterm 的数据，避免重放程序的设备查询。
export function replayScreen(state: string[], mask: number, keys: KeyModes | undefined, lines: string[], saved: string[]) {
  let text = ''
  const [y, x, standard, button, all, sgr, alt, height, savedY, savedX, visible, cursorKeys, keypad] = state
  // 备用屏幕下，-S 返回普通回滚 + 当前全屏画面，-a 返回程序启动前的可见屏。
  // 按原顺序重建两个缓冲区，退出 vim/less 后才能回到原提示符和历史。
  const rows = Number(height)
  if (alt === '1') {
    if (rows > 0 && rows <= lines.length && saved.length) {
      text = lines.slice(0, -rows).concat(saved).join('\r\n')
      text += '\x1b[0m' + cursorPosition(savedY, savedX) + '\x1b[?1049h\x1b[H'
      text += lines.slice(-rows).join('\r\n')
    } else {
      text = '\x1b[?1049h\x1b[H' + lines.join('\r\n')
    }
  } else {
    text = lines.join('\r\n')
  }
  if (keys) {
    const normal = keys.replay(false)
    const alternate = keys.replay(true)
    text = normal + (alt !== '1' && alternate ? '\x1b[?1049h' + alternate + '\x1b[?1049l' : '') + text
    if (alt === '1') text += alternate
  }
  text += cursorPosition(y, x)
  if (visible === '0') text += '\x1b[?25l'
  if (cursorKeys === '1') text += '\x1b[?1h'
  if (keypad === '1') text += '\x1b='
  const mouse = all === '1' ? 1003 : button === '1' ? 1002 : standard === '1' ? 1000 : 0
  if (mouse) text += `\x1b[?${mouse}h`
  if (mask & 1) text += '\x1b[?2004h'
  if (mask & 2) text += '\x1b[?1004h'
  if (sgr === '1') text += '\x1b[?1006h'
  return text
}
