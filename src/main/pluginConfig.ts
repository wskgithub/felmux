import { readFileSync, statSync } from 'node:fs'

// Only a missing file means a fresh profile. Unreadable preferences must not
// silently become defaults or be overwritten on the next button click.
export function readPluginConfig(file: string) {
  const stat = statSync(file, { throwIfNoEntry: false })
  if (!stat) return undefined
  if (!stat.isFile() || stat.size > 4 * 1024 * 1024) throw Error('invalid plugin settings')
  return readFileSync(file, 'utf8')
}
