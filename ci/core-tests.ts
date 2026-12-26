import assert from 'node:assert/strict'
import { KeyModes, setKeyMode } from '../src/shared/keyModes'
import { connections, sshProfile } from '../src/shared/ssh'
import { OutputQueue } from '../src/main/outputQueue'
import { replayScreen } from '../src/main/replayScreen'
import { clearSnapshots, portable, rotateSnapshot, saveSnapshot, snapshots, type Workspace } from '../src/renderer/src/workspaceData'
import { selection } from '../src/renderer/src/WorkspacePreview'

import { singleDeviceReplies } from '../src/main/testSuites/deviceReplies'

const reply = '\x1b[1;1R\x1b[0n\x1b[?1;2'
assert.ok(singleDeviceReplies(reply + 'cz', 1))
assert.ok(singleDeviceReplies(reply + ';4cz', 1))
assert.ok(!singleDeviceReplies(reply + ';4c', 1))
assert.ok(!singleDeviceReplies(reply + 'c\x1b[?1;2cz', 1))
assert.ok(!singleDeviceReplies(reply + ';4cz', 2))
assert.ok(!singleDeviceReplies(reply + ';cz', 1))

const keys = new KeyModes('0,1:0,2')
setKeyMode(keys.normal, '=', 4, 2)
assert.equal(keys.encode(), '0,5:0,2')
setKeyMode(keys.normal, '<', 1)
assert.equal(keys.encode(), '0:0,2')
assert.equal(new KeyModes('0,32:1').encode(), '0:0')
const fields = '1 2 0 1 0 1 1 2 0 3 0 1 0'.split(' ')
const screen = replayScreen(fields, 3, keys, ['history', 'vim', 'line'], ['normal', 'prompt'])
assert.ok(screen.includes('history\r\nnormal\r\nprompt'))
assert.ok(screen.includes('\x1b[?1049h\x1b[Hvim\r\nline\x1b[=0u\x1b[>2u'))
assert.ok(screen.endsWith('\x1b[?1002h\x1b[?2004h\x1b[?1004h\x1b[?1006h'))
assert.ok(!screen.includes('\x1b[?u'))
assert.ok(replayScreen(fields, 0, keys, ['vim'], []).startsWith('\x1b[?1049h'))

const ssh = { id: 'ssh-11111111-2222-3333-4444-555555555555', name: 'test', host: '::1',
  port: '2222', user: 'me', keepAlive: false }
assert.deepEqual(connections([{ ...ssh, password: 'not-saved', args: ['extra'] }, ssh]), [ssh])
assert.deepEqual(sshProfile(ssh, true).args, ['-p', '2222', '-l', 'me', '--', '::1'])
for (const invalid of [{ host: '-bad' }, { host: 'name --flag' }, { user: 'a\nb' }, { port: '65536' }])
  assert.equal(connections([{ ...ssh, ...invalid }]).length, 0)

const events: unknown[][] = []
const q = new OutputQueue((...args) => events.push(args))
q.setVisible(['fg'])
q.forward('term:data', 'bg', 'x'.repeat(16400))
q.flush()
q.forward('term:data', 'bg', 'a')
q.parsed('bg', 0)
q.flush(false)
assert.equal(events.length, 1)
q.forward('term:data', 'fg', 'f')
assert.equal(events[1][2], 'f')
q.parsed('bg', Number(events[0][3]))
q.flush(false)
q.forward('term:data', 'bg', 'b')
q.forward('term:exit', 'bg')
assert.deepEqual(events.slice(2).map(([channel, , text]) => [channel, text]),
  [['term:data', 'a'], ['term:data', 'b'], ['term:exit', undefined]])
q.forward('term:data', 'bg', 'stale')
q.reset()
q.flush()
assert.equal(events.length, 5)

const memory = new Map<string, string>()
Object.assign(globalThis, { localStorage: {
  getItem: (k: string) => memory.get(k), setItem: (k: string, v: string) => memory.set(k, v),
  removeItem: (k: string) => memory.delete(k)
} })
const workspace: Workspace = { name: 'test', tabs: [{ tab: { id: 't', profileId: 'bash', title: 'mix' },
  directories: ['/a', '/b'], profiles: ['bash', 'zsh'], captions: ['one', 'two'], active: 1, renamed: true,
  layout: '00ab,80x20,0,0{39x20,0,0,0,40x20,40,0,1}' }],
  active: 't', groups: [], width: 800, height: 500, fontFamily: '', fontSize: 14, command: 'echo omitted' }
assert.ok(!portable(workspace).includes('echo omitted'))
const [partial] = selection(workspace.tabs, new Set(['t:0']))
assert.deepEqual([partial.profiles, partial.directories, partial.captions, partial.active, partial.layout],
  [['zsh'], ['/b'], ['two'], 0, ''])
assert.throws(() => portable({ ...workspace, tabs: [{ ...workspace.tabs[0], profiles: ['bash', ssh.id] }] }))
memory.set('term-manager.previous.v1', JSON.stringify([workspace]))
rotateSnapshot(5)
assert.equal(snapshots().length, 1)
saveSnapshot({ ...workspace, name: 'new' }, 5)
assert.equal(snapshots().length, 1)
for (let i = 0; i < 7; i++) saveSnapshot({ ...workspace, width: 900 + i }, 5)
assert.deepEqual(snapshots().map((w) => w.width), [906, 905, 904, 903, 902])
rotateSnapshot(2)
assert.deepEqual(snapshots().map((w) => w.width), [906, 905])
clearSnapshots()
assert.equal(memory.size, 0)
console.log('CORE_OK replay ssh output workspaces snapshots')
