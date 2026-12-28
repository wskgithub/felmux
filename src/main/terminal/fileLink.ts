import { isFileLink, withoutLocation } from '../../shared/fileLink'
import { homedir, hostname } from 'os'
import { resolve } from 'path'
import { fileURLToPath } from 'url'

const unsafe = /[\x00-\x1f\x7f\\]/

// Resolve names only. The authorized built-in Files panel owns all filesystem access.
export async function resolveFileLink(raw: unknown, cwd: () => Promise<string | undefined>) {
  if (typeof raw !== 'string' || !raw || raw.length > 16384 || unsafe.test(raw) || !isFileLink(raw)) return
  let path = withoutLocation(raw)
  if (/^file:/i.test(raw)) {
    // Check the authority before URL normalization. Never turn a remote share into a local path.
    const match = /^file:(?:\/\/([^/]*))?(\/[^?#]*)(?:[?#].*)?$/i.exec(raw)
    if (!match) return
    const host = match[1]?.toLowerCase()
    if (host && host !== 'localhost' && host !== hostname().toLowerCase()) return
    if (match[2].startsWith('//')) return
    try {
      path = fileURLToPath('file://' + withoutLocation(match[2]))
    } catch {
      return
    }
  }
  if (!path || unsafe.test(path) || path.startsWith('//')) return
  if (path.startsWith('~/')) path = resolve(homedir(), path.slice(2))
  if (!path.startsWith('/')) {
    const dir = await cwd()
    if (!dir?.startsWith('/')) return
    path = resolve(dir, path)
  }
  if (path.length <= 4096) return resolve(path)
}
