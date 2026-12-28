import { KeyModes, setKeyMode } from '../../shared/keyModes'

export const PASTE = 1
export const FOCUS = 2
export const ALTERNATE = 4
export const PERSISTED = PASTE | FOCUS

interface ModeState {
  mask: number
  keys?: KeyModes
  tail?: string
}

// 按 pane 独立解析。普通输出不复制，只保留可能跨 %output 块的控制序列。
// tmux 不提供完整的键盘模式，普通屏与备用屏必须维护各自的协商栈。
export function readModes(
  state: ModeState,
  payload: Buffer,
  onCommand: (event: string, value?: string) => void
) {
  const data = (state.tail ?? '') + payload.toString('latin1')
  const tail = data.match(/\x1b(?:\[(?:[?<>=][\d;]{0,64})?|\][^\x00-\x1f]{0,128}\x1b?)?$/)?.[0]
  let { mask, keys } = state
  let keysChanged = false
  let editor = false
  const sequences =
    /\x1b(?:c|\[\?([\d;]{1,64})([hl])|\]133;([CD])(?:;([^\x00-\x1f]{0,120}))?(?:\x07|\x1b\\)|\[([<>=])(\d{0,8})(?:;(\d{1,3}))?u)/g
  let match: RegExpExecArray | null
  while ((match = sequences.exec(data))) {
    const [, modes, action, event, value, prefix, code, operation] = match
    if (prefix) {
      keys ??= new KeyModes()
      setKeyMode(mask & ALTERNATE ? keys.alternate : keys.normal, prefix, Number(code), Number(operation))
      keysChanged = true
    } else if (event) {
      if (!(mask & ALTERNATE)) onCommand(event, value?.split(';')[0])
    } else if (!modes) {
      mask = 0
      keysChanged ||= !!keys
      keys = undefined
    } else {
      for (const mode of modes.split(';')) {
        const bit =
          mode === '2004'
            ? PASTE
            : mode === '1004'
              ? FOCUS
              : ['47', '1047', '1049'].includes(mode)
                ? ALTERNATE
                : 0
        if (bit === PASTE && action === 'h' && !(mask & ALTERNATE)) editor = true
        mask = action === 'h' ? mask | bit : mask & ~bit
      }
    }
  }
  return { mask, tail, keys, keysChanged, editor }
}
