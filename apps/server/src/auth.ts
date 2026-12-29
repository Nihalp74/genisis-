import { GenesisError, record } from '@genesis/contracts'
import type { Principal } from '@genesis/identity'
import type { SessionInfo, SqliteDirectory } from '@genesis/storage/directory'

export interface AuthStatus { state: 'setup' | 'signed-out' | 'signed-in'; name?: string }
export interface AuthReply { status: AuthStatus; sessions?: SessionInfo[]; /** A new token to store, or null to clear it. */ token?: string | null }

/** Account operations. Each one that proves who someone is starts a fresh session. */
export async function auth(dir: SqliteDirectory, token: string | undefined, device: string, body: unknown): Promise<AuthReply> {
  const a = record(body, 'Request')
  const who = dir.session(token)
  const enter = (p: Principal): AuthReply => {
    if (token) dir.endSession(token)
    return { status: { state: 'signed-in', name: p.name }, token: dir.startSession(p.id, device) }
  }
  const me = (): Principal => { if (!who) throw new GenesisError('signed-out', 'Sign in first.'); return who }
  switch (a.action) {
    case 'status': return { status: who ? { state: 'signed-in', name: who.name } : { state: dir.hasAccounts() ? 'signed-out' : 'setup' } }
    case 'setup': return enter(await dir.createFirst(a.name, a.password))
    case 'sign-in': return enter(await dir.signIn(a.name, a.password))
    case 'join': return enter(await dir.join(a.code, a.name, a.password))
    case 'recover': return enter(await dir.recover(a.code, a.password))
    case 'sign-out': if (token) dir.endSession(token); return { status: { state: 'signed-out' }, token: null }
    case 'accept': await dir.accept(a.code, me()); break
    case 'change-password': await dir.changePassword(me(), token!, a.old, a.password); break
    case 'end-other-sessions': dir.endOtherSessions(me().id, token!); break
    case 'delete-account': await dir.deleteAccount(me(), a.password); return { status: { state: dir.hasAccounts() ? 'signed-out' : 'setup' }, token: null }
    case 'sessions': break
    default: throw new GenesisError('not-found', 'Genesis does not know that request.')
  }
  const p = me()
  return { status: { state: 'signed-in', name: p.name }, sessions: dir.sessions(p.id, token!) }
}
