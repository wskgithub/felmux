import { app } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'

export interface TransportCodec {
  // Only pass an exclusive, mutable stdout buffer. Descriptors never alias the input.
  decode(data: Buffer, rows: Uint32Array): number
}

// Always resolve from this build. Never search the current terminal's working directory.
function load(): TransportCodec | undefined {
  const option = process.env.TERM_MANAGER_CORE ?? 'auto'
  if (option === 'typescript') return
  if (!['rust', 'auto'].includes(option)) throw Error('Invalid TERM_MANAGER_CORE')
  const path = app.isPackaged
    ? join(process.resourcesPath, 'term_transport.node')
    : join(__dirname, '../../native/target/release/term_transport.node')
  try {
    const codec: TransportCodec = createRequire(__filename)(path)
    const row = new Uint32Array(4)
    const sample = Buffer.from('%output %1 a\\033\n')
    if (codec.decode(sample, row) !== 1 || sample[1] !== 27 || row[3] !== 1)
      throw Error('Incompatible transport')
    return codec
  } catch (err) {
    if (option === 'rust') throw err
    if (app.isPackaged) console.warn('[transport] Using TypeScript fallback', err)
  }
}

export const nativeTransport = load()
