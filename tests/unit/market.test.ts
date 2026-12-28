import assert from 'node:assert/strict'
import { test } from 'node:test'
import { generateKeyPairSync, sign } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { signingBytes } from '../../src/main/plugins/pluginSignature'
import { PluginMarket, listing } from '../../src/main/plugins/pluginMarket'

const payload = readFileSync('catalog/focus-timer.tmplugin', 'utf8')
const key = generateKeyPairSync('ed25519')
const raw = JSON.stringify({
  format: 2,
  payload,
  publicKey: key.publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  signature: sign(null, signingBytes(payload), key.privateKey).toString('base64')
})
const url = 'https://plugins.example/review/index.json'
test('market fetches only the requested index and selected signed package from the same directory', async () => {
  const item = listing(raw, 'MIT')
  const calls: string[] = []
  const market = new PluginMarket(async (source) => {
    calls.push(source.href)
    return source.href === url ? JSON.stringify([item]) : raw
  })
  assert.deepEqual(calls, [])
  assert.deepEqual(await market.load(url), [item])
  assert.deepEqual(calls, [url])
  assert.equal(await market.download(item.id, item.digest), raw)
  assert.deepEqual(calls, [url, 'https://plugins.example/review/focus-timer.tmplugin'])
})
test('market rejects unsafe sources, forged metadata, stale and unsigned packages', async () => {
  const item = listing(raw, 'MIT')
  let index: unknown = [item],
    data = raw,
    count = 0
  const market = new PluginMarket(async (source) => {
    count++
    return source.href === url ? JSON.stringify(index) : data
  })
  for (const source of [
    'http://example.org/index.json',
    'file:///a',
    'https://me:secret@example.org/index.json',
    url + '?token=a',
    url + '#test'
  ]) {
    await assert.rejects(market.load(source))
  }
  assert.equal(count, 0)
  for (index of [
    {},
    [item, item],
    [{ ...item, id: '../sample' }],
    [{ ...item, name: '\u202etest' }],
    [{ ...item, signer: '' }],
    [{ ...item, url: 'https://other.example/' }]
  ])
    await assert.rejects(market.load(url))
  for (const change of [{ name: 'Other' }, { version: '1.2.3' }, { signer: '0'.repeat(64) }]) {
    index = [{ ...item, ...change }]
    await market.load(url)
    await assert.rejects(market.download(item.id, item.digest))
  }
  index = [item]
  await market.load(url)
  await assert.rejects(market.download('other', item.digest))
  for (data of [raw + ' ', payload]) await assert.rejects(market.download(item.id, item.digest))
  index = null
  await assert.rejects(market.load(url))
  data = raw
  await assert.rejects(market.download(item.id, item.digest))
})
