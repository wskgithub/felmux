// Require a path prefix or a filename. A URL (including its path) stays a single token.
const filename =
  /\.(?:png|jpe?g|gif|svg|webp|bmp|ico|avif|html?|md|markdown|jsonl?|txt|log|[cm]?[jt]sx?|css|ya?ml|toml|xml|csv|sh|py|go|rs|cpp|c|h|java)$/i
export function withoutLocation(text: string) {
  return text.replace(/(?::\d+(?::\d+)?|#L\d+(?:C\d+)?(?:-L?\d+)?)$/i, '')
}

export function isFileLink(text: string) {
  if (/^file:\//i.test(text)) return true
  const name = withoutLocation(text)
  if (/^[a-z][a-z0-9+.-]*:/i.test(name) || name.startsWith('//')) return false
  if (/^(?:~|\.{1,2})?\/.+/.test(name)) return true
  return /^[\p{L}\p{N}_.@-]/u.test(name) && (filename.test(name) || /^[^:]+\/[^/]+\.[\w-]+$/.test(name))
}
