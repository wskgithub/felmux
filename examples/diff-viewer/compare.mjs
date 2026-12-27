function lines(s) {
  if (s.length > 524288) throw Error('limit')
  const out = s.replace(/\r\n/g, '\n').match(/[^\n]*\n|[^\n]+$/g) ?? []
  if (out.length > 12000) throw Error('limit')
  return out
}
export function compare(before, after) {
  const a = lines(before),
    b = lines(after)
  let i = 0,
    j = 0,
    m = a.length,
    n = b.length
  const rows = []
  function emit(kind) {
    const text = kind === 'add' ? b[j] : a[i]
    rows.push({ kind, text, left: kind === 'add' ? 0 : ++i, right: kind === 'del' ? 0 : ++j })
  }
  while (i < m && j < n && a[i] === b[j]) emit('same')
  while (m > i && n > j && a[m - 1] === b[n - 1]) {
    m--
    n--
  }
  // Bound the LCS matrix. For a large middle block retain both sides in full.
  const height = m - i + 1,
    width = n - j + 1,
    coarse = height * width > 1000000
  if (coarse) {
    while (i < m) emit('del')
    while (j < n) emit('add')
  } else {
    const scores = new Uint16Array(height * width)
    const base = i * width + j
    for (let x = m - 1; x >= i; x--)
      for (let y = n - 1; y >= j; y--) {
        const k = x * width + y - base
        scores[k] = a[x] === b[y] ? 1 + scores[k + width + 1] : Math.max(scores[k + width], scores[k + 1])
      }
    while (i < m || j < n) {
      const k = i * width + j - base
      if (i < m && j < n && a[i] === b[j]) emit('same')
      else if (j === n || (i < m && scores[k + width] >= scores[k + 1])) emit('del')
      else emit('add')
    }
  }
  while (i < a.length) emit('same')
  return { rows, coarse }
}
