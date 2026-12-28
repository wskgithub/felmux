import { get } from 'node:https'
import type { MarketItem } from '../../shared/types'
import { parsePackage } from './pluginPackages'

const fields: Record<keyof MarketItem, number> = {
  id: 64,
  name: 80,
  version: 32,
  author: 80,
  description: 360,
  license: 48,
  signer: 64,
  digest: 64
}
const keys = Object.keys(fields) as (keyof MarketItem)[]
const hex = /^[0-9a-f]{64}$/

function validate(item: MarketItem) {
  if (
    !item ||
    Object.keys(item).length !== keys.length ||
    keys.some((k) => {
      const s = item[k]
      return typeof s !== 'string' || s.length > fields[k] || /[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(s)
    }) ||
    !item.name.trim() ||
    !item.license.trim() ||
    !/^[a-z][a-z0-9-]*$/.test(item.id) ||
    !/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(item.version) ||
    !hex.test(item.digest) ||
    !hex.test(item.signer)
  )
    throw Error('market-index')
  return item
}
export function listing(raw: string, license: string): MarketItem {
  const { id, name, version, author = '', description = '', signer, digest } = parsePackage(raw)
  if (!signer) throw Error('signature')
  return validate({ id, name, version, author, description, license, signer, digest })
}
export function parseIndex(text: string) {
  const items: MarketItem[] = JSON.parse(text)
  if (
    Buffer.byteLength(text) > 262144 ||
    !Array.isArray(items) ||
    items.length > 200 ||
    new Set(items.map((item) => validate(item).id)).size !== items.length
  )
    throw Error('market-index')
  return items
}
// No browser session, redirects or ambient cookies. Bound both elapsed time and wire bytes.
function readHttps(url: URL, limit: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const req = get(url, { agent: false, signal: AbortSignal.timeout(12000) }, (res) => {
      res.on('error', reject)
      if (res.statusCode !== 200 || Number(res.headers['content-length']) > limit) {
        res.destroy()
        reject(Error('market-http'))
        return
      }
      const chunks: Buffer[] = []
      let size = 0
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > limit) {
          res.destroy()
          reject(Error('market-size'))
          return
        }
        chunks.push(chunk)
      })
      res.on('end', () => {
        try {
          resolve(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks)))
        } catch {
          reject(Error('market-encoding'))
        }
      })
    })
    req.on('error', reject)
  })
}
export class PluginMarket {
  private current?: { url: URL; items: MarketItem[] }
  private busy = false
  constructor(private fetchText = readHttps) {}
  async load(source: string) {
    if (this.busy) throw Error('market-busy')
    this.current = undefined
    if (typeof source !== 'string' || source.length > 1024) throw Error('market-source')
    const url = new URL(source)
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.endsWith('.json')
    )
      throw Error('market-source')
    this.busy = true
    try {
      const items = parseIndex(await this.fetchText(url, 262144))
      this.current = { url, items }
      return items
    } finally {
      this.busy = false
    }
  }
  async download(id: string, digest: string) {
    const entry = this.current?.items.find((i) => i.id === id && i.digest === digest)
    if (!this.current || !entry || this.busy) throw Error('market')
    this.busy = true
    try {
      const raw = await this.fetchText(new URL(entry.id + '.tmplugin', this.current.url), 2097152)
      const actual = listing(raw, entry.license)
      if (keys.some((k) => actual[k] !== entry[k])) throw Error('market-mismatch')
      return raw
    } finally {
      this.busy = false
    }
  }
}
