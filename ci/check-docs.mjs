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

// 正式版下载入口与实际分发文件保持一致。开发版 README 可继续指向上一正式版。
const packages = [
  `term-manager_${version}_amd64.deb`,
  `term-manager-${version}.x86_64.rpm`,
  `term-manager-${version}.AppImage`
]
if (!version.includes('-')) {
  const prefix = `https://github.com/wskgithub/term-manager/releases/download/v${version}/`
  for (const file of ['README.md', 'README.zh-CN.md']) {
    const text = read(file)
    for (const asset of [...packages, 'SHA256SUMS']) {
      assert.ok(text.includes('](' + prefix + asset + ')'), file + ' missing download for ' + asset)
    }
  }
}

// 校验和文件同样决定发布附件清单，拒绝缺包、重名、旧版本或多余条目。
const manifest = process.argv.indexOf('--checksums')
if (manifest !== -1) {
  const lines = read(process.argv[manifest + 1])
    .trimEnd()
    .split('\n')
  const names = lines.map((line) => {
    assert.match(line, /^[a-f0-9]{64}  [\w.-]+$/)
    return line.slice(66)
  })
  assert.deepEqual(names.sort(), packages.sort(), 'Unexpected release assets')
}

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
