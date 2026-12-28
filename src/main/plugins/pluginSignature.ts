import { createHash, createPublicKey, verify } from 'node:crypto'

// Sign the exact format-1 bytes. No JSON key sorting or second serialization.
export const signingBytes = (payload: string) => Buffer.from('term-manager:tmplugin:v2\0' + payload)

function decode(value: unknown, size: number) {
  if (typeof value === 'string' && value.length === Math.ceil(size / 3) * 4) {
    const bytes = Buffer.from(value, 'base64')
    if (bytes.length === size && bytes.toString('base64') === value) return bytes
  }
  throw Error('signature')
}

export function openEnvelope(raw: string): { bundle: unknown; signer?: string } {
  const outer = JSON.parse(raw)
  if (outer?.format !== 2) return { bundle: outer }
  try {
    const { payload, publicKey, signature } = outer
    if (Object.keys(outer).length !== 4 || typeof payload !== 'string' || /[\uD800-\uDFFF]/u.test(payload))
      throw Error('signature')
    const der = decode(publicKey, 44)
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' })
    if (
      key.asymmetricKeyType !== 'ed25519' ||
      !verify(null, signingBytes(payload), key, decode(signature, 64))
    )
      throw Error('signature')
    return { bundle: JSON.parse(payload), signer: createHash('sha256').update(der).digest('hex') }
  } catch {
    throw Error('signature')
  }
}
