import { GenesisError } from '@genesis/contracts'
import type { CallName, Calls, Host, Reply } from '@genesis/host'
import { LOCAL } from '@genesis/identity'

export interface AuthStatus { state: 'setup' | 'signed-out' | 'signed-in'; name?: string }
export interface SessionInfo { id: string; device: string; seenAt: string; current: boolean }
export interface AuthResult { status: AuthStatus; sessions?: SessionInfo[] }
export type AuthAction = 'status' | 'setup' | 'sign-in' | 'join' | 'recover' | 'sign-out' | 'accept' | 'change-password' | 'end-other-sessions' | 'delete-account' | 'sessions'

export interface Client {
  readonly edition: 'server' | 'browser'
  readonly version: string
  ask<N extends CallName>(workspaceId: string, name: N, args: Calls[N][0]): Promise<Calls[N][1]>
  /** Missing in the browser edition, which has one person and no accounts. */
  auth?(action: AuthAction, args?: Record<string, string>): Promise<AuthResult>
}
function open<T>(r: Reply<T>): T {
  if (!r.ok) throw new GenesisError(r.error.code, r.error.message)
  return r.result
}
async function post(path: string, body: unknown): Promise<never> {
  let r: Response
  try {
    r = await fetch(path, { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Genesis': '1' }, body: JSON.stringify(body) })
  } catch { throw new GenesisError('offline', 'Genesis is not running.') }
  if (!(r.headers.get('content-type') ?? '').includes('json')) throw new GenesisError('internal', 'Genesis refused that request. Reload the page and try again.')
  return open(await r.json() as Reply<never>)
}

export const httpClient = (version: string): Client => ({
  edition: 'server', version,
  ask: (workspace, name, args) => post('/api/call', { workspace, name, args }),
  auth: (action, args) => post('/api/auth', { ...args, action }),
})
export const localClient = (host: Host, version: string): Client => ({
  edition: 'browser', version,
  async ask(workspace, name, args) { return open(await host.call(LOCAL, workspace, name, args) as Reply<never>) },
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
