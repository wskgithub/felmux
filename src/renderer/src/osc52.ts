const MAX_BYTES = 1 << 20
const MAX_ENCODED = 4 * Math.ceil(MAX_BYTES / 3)
const utf8 = new TextDecoder()

// 只解析 OSC 52 写请求。最后一组的填充可占两个字符，必须再核对实际字节数。
export function decodeOsc52(data: string): string | undefined {
  const semi = data.indexOf(';')
  if (semi < 0 || data.length - semi - 1 > MAX_ENCODED) return
  const b64 = data.slice(semi + 1)
  if (!b64 || b64 === '?') return
  try {
    const binary = atob(b64)
    if (!binary.length || binary.length > MAX_BYTES) return
    // 避免 Uint8Array.from 对大字符串逐字符迭代并分配中间数组。
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return utf8.decode(bytes)
  } catch {
    // 非法 base64 不改变剪贴板。
    return
  }
}
