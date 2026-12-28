import assert from 'node:assert/strict'
import { test } from 'node:test'
import { homedir, hostname } from 'node:os'
import { join } from 'node:path'
import { Terminal } from '@xterm/xterm'
import { resolveFileLink } from '../../src/main/terminal/fileLink'
import { fileLinks, fileTokens } from '../../src/renderer/src/terminal/fileLinks'

test('local paths and OSC 8 URIs resolve without opening or reading the target', async () => {
  const noCwd = async () => {
    throw Error('unnecessary pane lookup')
  }
  for (const [link, expected] of [
    ['file:///tmp/%E5%9B%BE%20%E7%89%87.png#L12', '/tmp/图 片.png'],
    ['file://LOCALHOST/tmp/a%23b.html?preview=1', '/tmp/a#b.html'],
    ['file://' + hostname() + '/tmp/f.txt:42:3', '/tmp/f.txt'],
    ['file:/tmp/test%3A123', '/tmp/test:123'],
    ['~/drafts/page.html', join(homedir(), 'drafts/page.html')],
    ['/tmp/100%/#1.png', '/tmp/100%/#1.png']
  ])
    assert.equal(await resolveFileLink(link, noCwd), expected)
  const cwd = async () => '/work/tree'
  assert.equal(await resolveFileLink('./foo.ts:11:3', cwd), '/work/tree/foo.ts')
  assert.equal(await resolveFileLink('../docs/notes.md#L23-L27', cwd), '/work/docs/notes.md')
  assert.equal(await resolveFileLink('report.json', cwd), '/work/tree/report.json')
  assert.equal(await resolveFileLink('report.json', async () => undefined), undefined)
})

test('untrusted URIs, remote authorities and invalid paths cannot open local files', async () => {
  for (const link of [
    'javascript:alert(1)',
    'data:text/html,abc.png',
    'ssh://server/home/p.png',
    'https://localhost/tmp/img.png',
    'file://remote.invalid/tmp/run.sh',
    'file://user@localhost/tmp/run.sh',
    'file://localhost:90/tmp/a.png',
    'file:////server/p.png',
    '//server/image.png',
    'file:relative.png',
    'file:///tmp/f%2Fname',
    'file:///tmp/%00',
    'file:///tmp/%0Afile',
    'file:///tmp/%ZZ',
    '/tmp/abc\n123',
    '/tmp/' + 'x'.repeat(4096)
  ])
    assert.equal(await resolveFileLink(link, async () => '/work'), undefined, link)
})

test('plain path links respect separators, quotes, source locations and other URL schemes', () => {
  const line =
    '图片：/tmp/图.png， (../report.html) [文档](./docs/a.md#L2) "a b.json" ~/a\\ b.svg src/main.ts:12:8'
  const tokens = fileTokens(line)
  assert.deepEqual(
    tokens.map((t) => t.text),
    ['/tmp/图.png', '../report.html', './docs/a.md#L2', 'a b.json', '~/a b.svg', 'src/main.ts:12:8']
  )
  for (const t of tokens) assert.equal(line.slice(t.start, t.end + 1).replace(/\\ /g, ' '), t.text)
  assert.deepEqual(
    fileTokens('https://localhost/foo.png ftp://host/doc.json ssh://server/file.md x / y 1/3'),
    []
  )
})

test('xterm coordinates preserve wide cells, wrapped paths and a wide glyph on the next row', async () => {
  const term = new Terminal({ cols: 11, rows: 8, allowProposedApi: true })
  try {
    await new Promise<void>((done) => {
      term.write('文件 /tmp/图片.png ./示例', done)
    })
    const links = fileLinks(term.buffer.active, 2, () => {})
    assert.deepEqual(
      links.map(({ text, range }) => [text, range.start, range.end]),
      [
        ['/tmp/图片.png', { x: 6, y: 1 }, { x: 8, y: 2 }],
        ['./示例', { x: 10, y: 2 }, { x: 4, y: 3 }]
      ]
    )
  } finally {
    term.dispose()
  }
})
