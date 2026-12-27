export function tasks(name, text) {
  if (text.length > 524288) throw Error('limit')
  const out = new Map()
  const add = (name, detail, prefix) => {
    if (!/^[a-zA-Z0-9_][a-zA-Z0-9_:./-]{0,119}$/.test(name) || typeof detail !== 'string') return
    if (out.size >= 1000) throw Error('limit')
    out.set(name, { name, detail: detail.slice(0, 512), command: prefix + name })
  }
  if (name === 'package.json') {
    const scripts = JSON.parse(text)?.scripts
    if (scripts && typeof scripts === 'object' && !Array.isArray(scripts))
      for (const [key, value] of Object.entries(scripts)) add(key, value, 'npm run ')
  } else if (['makefile', 'Makefile', 'GNUmakefile'].includes(name)) {
    for (const line of text.split(/\r?\n/)) {
      if (!line || /^[\t#.]/.test(line)) continue
      const colon = line.indexOf(':')
      if (colon < 1 || line[colon + 1] === '=' || line.slice(0, colon).includes('=')) continue
      const keys = line.slice(0, colon).trim().split(/\s+/)
      if (keys.every((k) => /^[a-zA-Z0-9_][a-zA-Z0-9_./-]*$/.test(k)))
        for (const key of keys) add(key, line.slice(colon + 1).trim(), 'make ')
    }
  } else throw Error('format')
  return Array.from(out.values())
}
