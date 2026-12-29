/** Who may do what in a workspace. The host asks here before every operation, so the interface is never the guard. */
import { GenesisError } from '@genesis/contracts'

/** reviewer reads and records findings on plans. member also changes work. owner also manages people, backups and deletion. */
export type Role = 'owner' | 'member' | 'reviewer'
export const ROLES: readonly Role[] = ['owner', 'member', 'reviewer']
/** Taking a copy out of the workspace is sharing, so it is granted separately. Owners always have it. */
export interface Grant { role: Role; canExport: boolean }
export type Permission = 'read' | 'review' | 'write' | 'export' | 'manage'

export interface Principal { id: string; name: string }
/** The browser edition has one person and no accounts. */
export const LOCAL: Principal = { id: 'owner', name: 'You' }

export function allows(g: Grant, p: Permission): boolean {
  if (g.role === 'owner') return true
  if (p === 'read' || p === 'review') return true
  if (p === 'write') return g.role === 'member'
  if (p === 'export') return g.canExport
  return false
}
const WHY: Record<Permission, string> = {
  read: 'You cannot open this workspace.', review: 'You cannot review in this workspace.', write: 'You can read this workspace but not change it. Ask an owner for the member role.',
  export: 'An owner has not allowed you to take copies out of this workspace.', manage: 'Only an owner of this workspace can do that.',
}
/** No grant looks the same as no workspace, so nobody learns which ones exist. */
export function require(g: Grant | null, p: Permission): void {
  if (!g) throw new GenesisError('not-found', 'That workspace does not exist, or you are not in it.')
  if (!allows(g, p)) throw new GenesisError('denied', WHY[p])
}

export interface Member extends Grant { accountId: string; name: string }
export interface Invitation { code: string; expiresAt: string }
export interface LogEntry { at: string; by: string; action: string }

export interface Access {
  grant(accountId: string, workspaceId: string): Promise<Grant | null>
  workspacesOf(accountId: string): Promise<string[]>
  /** Makes the creator of a new workspace its owner. */
  own(accountId: string, workspaceId: string): Promise<void>
  nameOf(accountId: string): Promise<string | null>
  members(workspaceId: string): Promise<Member[]>
  setGrant(by: string, workspaceId: string, accountId: string, g: Grant): Promise<void>
  removeMember(by: string, workspaceId: string, accountId: string): Promise<void>
  invite(by: string, workspaceId: string, g: Grant): Promise<Invitation>
  log(workspaceId: string, by: string | null, action: string): Promise<void>
  readLog(workspaceId: string): Promise<LogEntry[]>
}

const noAccounts = (): never => { throw new GenesisError('unsupported', 'This edition has no accounts. Install Genesis on a computer to work with other people.') }
/** One person who owns everything in this browser. */
export const localAccess = (ids: () => Promise<string[]>): Access => ({
  async grant(_a, w) { return (await ids()).includes(w) ? { role: 'owner', canExport: true } : null },
  workspacesOf: ids, async own() {}, async nameOf() { return null }, async members() { return [] },
  async setGrant() { noAccounts() }, async removeMember() { noAccounts() }, async invite() { return noAccounts() }, async log() {}, async readLog() { return [] },
})
