import { GenesisError } from '@genesis/contracts'
import type { CallName, Calls, Host, Reply } from '@genesis/host'

export interface Client {
  readonly edition: 'server' | 'browser'
  readonly version: string
  ask<N extends CallName>(profileId: string, name: N, args: Calls[N][0]): Promise<Calls[N][1]>
}
function open<T>(r: Reply<T>): T {
  if (!r.ok) throw new GenesisError(r.error.code, r.error.message)
  return r.result
}

export const httpClient = (version: string): Client => ({
  edition: 'server', version,
  async ask(profile, name, args) {
    let r: Response
    try {
      r = await fetch('/api/call', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Genesis': '1' }, body: JSON.stringify({ profile, name, args }) })
    } catch { throw new GenesisError('offline', 'Genesis is not running.') }
    if (!(r.headers.get('content-type') ?? '').includes('json')) throw new GenesisError('internal', 'Genesis refused that request. Reload the page and try again.')
    return open(await r.json() as Reply<never>)
  },
})
export const localClient = (host: Host, version: string): Client => ({
  edition: 'browser', version,
  async ask(profile, name, args) { return open(await host.call(profile, name, args) as Reply<never>) },
})

type Downloads = { save(f: { filename: string; data: string }): Promise<unknown> }
type Platform = { claude?: { use(n: string): Promise<unknown> } }

/** Gives the person a file. Returns false when this browser cannot, so the caller can offer the text instead. */
export async function saveFile(filename: string, data: string): Promise<boolean> {
  const platform = (globalThis as Platform).claude
  if (platform) {
    const d = await Promise.race([platform.use('downloads').catch(() => null), new Promise<null>(r => setTimeout(() => r(null), 4000))]) as Downloads | null
    if (!d) return false
    try { await d.save({ filename, data }); return true } catch { return false }
  }
  if (globalThis.self !== globalThis.top) return false
  const url = URL.createObjectURL(new Blob([data], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
  return true
}
