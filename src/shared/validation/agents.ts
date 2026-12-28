export const AGENT_NAME_MAX = 40
export const CUSTOM_AGENTS_MAX = 20
const ARG = /^[A-Za-z0-9_./=,:@%+-]+$/

// 设置页和落盘校验共用。不能跳过稀疏数组的空位。
export function validAgentArgs(value: unknown): value is string[] {
  if (!Array.isArray(value) || !value.length || value.length > 8) return false
  for (const arg of value) {
    if (typeof arg !== 'string' || !arg || arg.length > 200 || !ARG.test(arg)) return false
  }
  return true
}
