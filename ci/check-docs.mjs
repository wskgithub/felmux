import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import assert from 'node:assert/strict'

const read = (file) => readFileSync(file, 'utf8')
const { version } = JSON.parse(read('package.json'))
const lock = JSON.parse(read('package-lock.json'))
assert.equal(lock.version, version, 'package-lock version')
assert.equal(lock.packages[''].version, version, 'package-lock root version')

// 只允许精确匹配当前版本，避免把相邻版本的说明一起发布。
const sections = read('CHANGELOG.md').split(/^## /m)
const matches = sections.filter((section) => section.startsWith(version + ' — '))
assert.equal(matches.length, 1, 'Expected exactly one changelog section for ' + version)
const notes = matches[0].split('\n').slice(1).join('\n').trim()
assert.ok(notes, 'Missing release notes')

const files = [
  ...readdirSync('.'),
  ...readdirSync('docs', { recursive: true }).map((name) => join('docs', name))
].filter((file) => file.endsWith('.md'))
for (const file of files) {
  const text = read(file).replace(/^```[\s\S]*?^```/gm, '')
  for (const [, href] of text.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^(?:[a-z]+:|#)/i.test(href)) continue
    const [path] = href.split('#')
    assert.ok(existsSync(resolve(dirname(file), decodeURIComponent(path))), file + ' → ' + href)
  }
}
console.log(process.argv.includes('--notes') ? notes : 'DOCS_OK ' + version + ' (' + files.length + ' files)')
