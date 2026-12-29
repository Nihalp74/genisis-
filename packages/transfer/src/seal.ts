import { GenesisError, record, text, int } from '@genesis/contracts'

/** A copy protected by a password: PBKDF2-SHA-256 for the key, AES-256-GCM for the content. Web Crypto does the work. */
export interface SealedCopy { format: 'genesis.sealed'; version: 1; kdf: 'PBKDF2-SHA-256'; iterations: number; salt: string; iv: string; data: string }
const ITERATIONS = 600_000

const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s) }
const bytes = (s: string): Uint8Array<ArrayBuffer> => { try { return Uint8Array.from(atob(s), c => c.charCodeAt(0)) } catch { throw new GenesisError('corrupt', 'This protected copy is damaged.') } }

async function keyFrom(password: string, salt: Uint8Array<ArrayBuffer>, iterations: number, use: 'encrypt' | 'decrypt') {
  const raw = await crypto.subtle.importKey('raw', new TextEncoder().encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey'])
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, raw, { name: 'AES-GCM', length: 256 }, false, [use])
}
export async function sealCopy(content: string, password: string): Promise<SealedCopy> {
  if (password.length < 10) throw new GenesisError('invalid', 'Use a password of at least 10 characters for the copy.')
  const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt, ITERATIONS, 'encrypt'), new TextEncoder().encode(content))
  return { format: 'genesis.sealed', version: 1, kdf: 'PBKDF2-SHA-256', iterations: ITERATIONS, salt: b64(salt), iv: b64(iv), data: b64(new Uint8Array(data)) }
}
export const isSealed = (v: unknown): boolean => v !== null && typeof v === 'object' && (v as { format?: unknown }).format === 'genesis.sealed'
export async function openSealed(v: unknown, password: string): Promise<string> {
  const r = record(v, 'The file')
  if (r.version !== 1 || r.kdf !== 'PBKDF2-SHA-256') throw new GenesisError('unsupported', 'This copy was protected by a newer version of Genesis.')
  const iterations = int(r.iterations, 'Iterations', 100_000)
  // A made-up file must not be able to keep the device busy for hours.
  if (iterations > 5_000_000) throw new GenesisError('invalid', 'This protected copy is damaged.')
  const salt = bytes(text(r.salt, 'Salt', 100)), iv = bytes(text(r.iv, 'Nonce', 100)), data = bytes(text(r.data, 'Content', 60_000_000))
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt, iterations, 'decrypt'), data))
  } catch { throw new GenesisError('denied', 'That password does not open this copy, or the file is damaged.') }
}
