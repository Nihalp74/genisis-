import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { GenesisError } from '@genesis/contracts'
import type { Access, Grant, Invitation, LogEntry, Member, Principal, Role } from '@genesis/identity'
import { transact, type SqliteRegistry } from './sqlite.ts'

const DAY = 86_400_000
export const SESSION_MS = 30 * DAY
const INVITE_MS = 7 * DAY, RECOVERY_MS = DAY / 24
const COST = { N: 2 ** 17, r: 8, p: 1 }
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
/** Letters and digits that are not mistaken for each other, 100 bits. */
const newCode = () => Array.from(randomBytes(20), b => '23456789ABCDEFGHJKMNPQRSTUVWXYZ'[b % 31]).join('').replace(/(.{5})(?=.)/g, '$1-')
const readCode = (c: string) => sha(c.toUpperCase().replace(/[^0-9A-Z]/g, ''))
const key = (name: string) => name.normalize('NFKC').trim().toLowerCase()

function derive(password: string, salt: Buffer, c: typeof COST): Promise<Buffer> {
  return new Promise((ok, no) => scrypt(password.normalize('NFKC'), salt, 32, { ...c, maxmem: 256 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))))
}
async function seal(password: string): Promise<string> {
  const salt = randomBytes(16)
  return ['scrypt', COST.N, COST.r, COST.p, salt.toString('base64'), (await derive(password, salt, COST)).toString('base64')].join('$')
}
async function matches(password: string, stored: string): Promise<boolean> {
  const [, N, r, p, salt, hash] = stored.split('$')
  const want = Buffer.from(hash ?? '', 'base64')
  return timingSafeEqual(await derive(password, Buffer.from(salt ?? '', 'base64'), { N: Number(N), r: Number(r), p: Number(p) }), want)
}
function goodPassword(v: unknown): string {
  if (typeof v !== 'string' || v.length < 10) throw new GenesisError('invalid', 'Use a password of at least 10 characters.')
  if (v.length > 200) throw new GenesisError('invalid', 'Use a password of at most 200 characters.')
  if (new Set(v).size < 4) throw new GenesisError('invalid', 'That password repeats too few characters. Try a few unrelated words.')
  return v
}
function goodName(v: unknown): string {
  const n = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : ''
  if (!n || n.length > 60) throw new GenesisError('invalid', 'Enter a name of up to 60 characters.')
  return n
}

export interface SessionInfo { id: string; device: string; seenAt: string; current: boolean }
type Row = Record<string, string | number | null>

/** Accounts, sessions and membership. Passwords, session tokens and codes are stored only as hashes. */
export class SqliteDirectory implements Access {
  #db: DatabaseSync
  #now: () => number
  #misses = new Map<string, { count: number; until: number }>()
  #blank = seal(randomBytes(16).toString('hex'))
  constructor(registry: SqliteRegistry, now: () => number = Date.now) { this.#db = registry.db; this.#now = now }
  #get(sql: string, ...a: (string | number | null)[]) { return this.#db.prepare(sql).get(...a) as Row | undefined }
  #run(sql: string, ...a: (string | number | null)[]) { return Number(this.#db.prepare(sql).run(...a).changes) }

  hasAccounts(): boolean { return this.#get('SELECT 1 FROM account LIMIT 1') !== undefined }

  /** The first account takes over workspaces made before accounts existed. Later ones need an invitation. */
  async createFirst(name: unknown, password: unknown): Promise<Principal> {
    const n = goodName(name), hash = await seal(goodPassword(password))
    let who!: Principal
    transact(this.#db, () => {
      if (this.hasAccounts()) throw new GenesisError('denied', 'Genesis already has an account. Sign in, or ask for an invitation.')
      who = this.#insert(n, hash)
      this.#run("INSERT INTO member (profile_id, account_id, role, can_export) SELECT id, ?, 'owner', 1 FROM profile", who.id)
    })
    return who
  }
  #insert(name: string, hash: string): Principal {
    if (this.#get('SELECT 1 FROM account WHERE name_key = ?', key(name))) throw new GenesisError('conflict', 'Someone here already uses that name. Choose another.')
    const id = `acct_${crypto.randomUUID()}`
    this.#run('INSERT INTO account (id, name, name_key, password, created_at) VALUES (?, ?, ?, ?, ?)', id, name, key(name), hash, new Date(this.#now()).toISOString())
    return { id, name }
  }

  async signIn(name: unknown, password: unknown): Promise<Principal> {
    const k = key(typeof name === 'string' ? name.slice(0, 200) : ''), now = this.#now()
    const miss = this.#misses.get(k)
    if (miss && miss.until > now) throw new GenesisError('denied', `Too many tries. Wait ${Math.ceil((miss.until - now) / 1000)} seconds, then try again.`)
    const row = this.#get('SELECT id, name, password FROM account WHERE name_key = ?', k)
    // An unknown name costs the same time as a wrong password, so neither is given away.
    const ok = await matches(typeof password === 'string' ? password.slice(0, 200) : '', row ? String(row.password) : await this.#blank)
    if (!row || !ok) {
      const count = (this.#misses.get(k)?.count ?? 0) + 1
      if (this.#misses.size > 10_000) this.#misses.clear()
      this.#misses.set(k, { count, until: count < 5 ? 0 : now + Math.min(15 * 60_000, 30_000 * 2 ** (count - 5)) })
      throw new GenesisError('denied', 'That name and password do not match.')
    }
    this.#misses.delete(k)
    return { id: String(row.id), name: String(row.name) }
  }

  startSession(accountId: string, device: string): string {
    const token = randomBytes(32).toString('base64url'), now = this.#now()
    this.#run('DELETE FROM session WHERE expires_at <= ?', now)
    this.#run('INSERT INTO session (token_hash, account_id, device, created_at, seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)', sha(token), accountId, device.slice(0, 120), now, now, now + SESSION_MS)
    return token
  }
  session(token: string | undefined): Principal | null {
    if (!token) return null
    const now = this.#now(), h = sha(token)
    const r = this.#get('SELECT a.id, a.name, s.seen_at FROM session s JOIN account a ON a.id = s.account_id WHERE s.token_hash = ? AND s.expires_at > ?', h, now)
    if (!r) return null
    if (now - Number(r.seen_at) > DAY / 24) this.#run('UPDATE session SET seen_at = ?, expires_at = ? WHERE token_hash = ?', now, now + SESSION_MS, h)
    return { id: String(r.id), name: String(r.name) }
  }
  endSession(token: string): void { this.#run('DELETE FROM session WHERE token_hash = ?', sha(token)) }
  sessions(accountId: string, token: string): SessionInfo[] {
    return (this.#db.prepare('SELECT token_hash, device, seen_at FROM session WHERE account_id = ? AND expires_at > ? ORDER BY seen_at DESC').all(accountId, this.#now()) as Row[])
      .map(r => ({ id: String(r.token_hash).slice(0, 16), device: String(r.device), seenAt: new Date(Number(r.seen_at)).toISOString(), current: r.token_hash === sha(token) }))
  }
  endOtherSessions(accountId: string, token: string): void { this.#run('DELETE FROM session WHERE account_id = ? AND token_hash <> ?', accountId, sha(token)) }

  async changePassword(who: Principal, token: string, old: unknown, next: unknown): Promise<void> {
    await this.signIn(who.name, old)
    const hash = await seal(goodPassword(next))
    transact(this.#db, () => { this.#run('UPDATE account SET password = ? WHERE id = ?', hash, who.id); this.endOtherSessions(who.id, token) })
  }

  /** Made from the computer Genesis runs on, by someone who can already open its files. */
  recoveryCode(name: string): string {
    const r = this.#get('SELECT id FROM account WHERE name_key = ?', key(name))
    if (!r) throw new GenesisError('not-found', 'No account has that name.')
    const code = newCode()
    transact(this.#db, () => {
      this.#run("DELETE FROM code WHERE kind = 'recovery' AND account_id = ?", String(r.id))
      this.#run("INSERT INTO code (code_hash, kind, expires_at, account_id) VALUES (?, 'recovery', ?, ?)", readCode(code), this.#now() + RECOVERY_MS, String(r.id))
    })
    return code
  }
  accountNames(): string[] { return (this.#db.prepare('SELECT name FROM account ORDER BY name_key').all() as Row[]).map(r => String(r.name)) }
  #take(code: unknown, kind: 'invite' | 'recovery'): Row {
    const h = readCode(typeof code === 'string' ? code.slice(0, 100) : '')
    const r = this.#get('SELECT * FROM code WHERE code_hash = ? AND kind = ? AND expires_at > ?', h, kind, this.#now())
    if (!r) throw new GenesisError('denied', 'That code is wrong, already used, or out of date.')
    this.#run('DELETE FROM code WHERE code_hash = ?', h)
    return r
  }
  async recover(code: unknown, password: unknown): Promise<Principal> {
    const hash = await seal(goodPassword(password))
    let who!: Principal
    transact(this.#db, () => {
      const id = String(this.#take(code, 'recovery').account_id)
      this.#run('UPDATE account SET password = ? WHERE id = ?', hash, id)
      this.#run('DELETE FROM session WHERE account_id = ?', id)
      who = { id, name: String(this.#get('SELECT name FROM account WHERE id = ?', id)!.name) }
      this.#misses.delete(key(who.name))
    })
    return who
  }

  async join(code: unknown, name: unknown, password: unknown): Promise<Principal> {
    const n = goodName(name), hash = await seal(goodPassword(password))
    let who!: Principal
    transact(this.#db, () => { who = this.#insert(n, hash); this.#accept(code, who) })
    return who
  }
  async accept(code: unknown, who: Principal): Promise<void> { transact(this.#db, () => this.#accept(code, who)) }
  #accept(code: unknown, who: Principal): void {
    const r = this.#take(code, 'invite'), w = String(r.profile_id)
    // An invitation never lowers what someone already has.
    if (!this.#get('SELECT 1 FROM member WHERE profile_id = ? AND account_id = ?', w, who.id))
      this.#run('INSERT INTO member (profile_id, account_id, role, can_export) VALUES (?, ?, ?, ?)', w, who.id, String(r.role), Number(r.can_export))
    this.#log(w, who.name, 'Joined with an invitation')
  }

  async deleteAccount(who: Principal, password: unknown): Promise<void> {
    await this.signIn(who.name, password)
    transact(this.#db, () => {
      const stuck = this.#get(`SELECT p.name FROM member m JOIN profile p ON p.id = m.profile_id WHERE m.account_id = ? AND m.role = 'owner'
        AND NOT EXISTS (SELECT 1 FROM member o WHERE o.profile_id = m.profile_id AND o.role = 'owner' AND o.account_id <> m.account_id)`, who.id)
      if (stuck) throw new GenesisError('invalid', `You are the only owner of “${String(stuck.name)}”. Delete that workspace or make someone else an owner first.`)
      this.#run('DELETE FROM account WHERE id = ?', who.id)
    })
  }

  /* ---------- Access ---------- */
  async grant(accountId: string, workspaceId: string): Promise<Grant | null> {
    const r = this.#get('SELECT role, can_export FROM member WHERE profile_id = ? AND account_id = ?', workspaceId, accountId)
    return r ? { role: r.role as Role, canExport: r.can_export === 1 || r.role === 'owner' } : null
  }
  async workspacesOf(accountId: string) { return (this.#db.prepare('SELECT profile_id FROM member WHERE account_id = ?').all(accountId) as Row[]).map(r => String(r.profile_id)) }
  async own(accountId: string, workspaceId: string) { this.#run("INSERT INTO member (profile_id, account_id, role, can_export) VALUES (?, ?, 'owner', 1)", workspaceId, accountId) }
  async nameOf(accountId: string) { const r = this.#get('SELECT name FROM account WHERE id = ?', accountId); return r ? String(r.name) : null }
  async members(w: string): Promise<Member[]> {
    return (this.#db.prepare('SELECT m.account_id, a.name, m.role, m.can_export FROM member m JOIN account a ON a.id = m.account_id WHERE m.profile_id = ? ORDER BY a.name_key').all(w) as Row[])
      .map(r => ({ accountId: String(r.account_id), name: String(r.name), role: r.role as Role, canExport: r.can_export === 1 || r.role === 'owner' }))
  }
  #keepAnOwner(w: string): void {
    if (!this.#get("SELECT 1 FROM member WHERE profile_id = ? AND role = 'owner'", w)) throw new GenesisError('invalid', 'A workspace needs at least one owner. Make someone else an owner first.')
  }
  async setGrant(by: string, w: string, accountId: string, g: Grant) {
    transact(this.#db, () => {
      if (!this.#run('UPDATE member SET role = ?, can_export = ? WHERE profile_id = ? AND account_id = ?', g.role, g.canExport ? 1 : 0, w, accountId)) throw new GenesisError('not-found', 'That person is not in this workspace.')
      this.#keepAnOwner(w)
      this.#log(w, by, `Changed ${String(this.#get('SELECT name FROM account WHERE id = ?', accountId)!.name)} to ${g.role}${g.role !== 'owner' && g.canExport ? ', may take copies' : ''}`)
    })
  }
  async removeMember(by: string, w: string, accountId: string) {
    transact(this.#db, () => {
      const name = this.#get('SELECT name FROM account WHERE id = ?', accountId)?.name
      if (!this.#run('DELETE FROM member WHERE profile_id = ? AND account_id = ?', w, accountId)) throw new GenesisError('not-found', 'That person is not in this workspace.')
      this.#keepAnOwner(w)
      this.#log(w, by, name === by ? 'Left the workspace' : `Removed ${String(name)}`)
    })
  }
  async invite(by: string, w: string, g: Grant): Promise<Invitation> {
    const code = newCode(), expires = this.#now() + INVITE_MS
    this.#run("DELETE FROM code WHERE expires_at <= ?", this.#now())
    this.#run("INSERT INTO code (code_hash, kind, expires_at, profile_id, role, can_export) VALUES (?, 'invite', ?, ?, ?, ?)", readCode(code), expires, w, g.role, g.canExport ? 1 : 0)
    this.#log(w, by, `Invited someone as ${g.role}`)
    return { code, expiresAt: new Date(expires).toISOString() }
  }
  #log(w: string | null, by: string, action: string): void { this.#run('INSERT INTO log (at, profile_id, by_name, action) VALUES (?, ?, ?, ?)', new Date(this.#now()).toISOString(), w, by, action.slice(0, 300)) }
  async log(w: string, by: string | null, action: string) { this.#log(w, by ?? 'Genesis', action) }
  async readLog(w: string): Promise<LogEntry[]> {
    return (this.#db.prepare('SELECT at, by_name, action FROM log WHERE profile_id = ? ORDER BY id DESC LIMIT 200').all(w) as Row[]).map(r => ({ at: String(r.at), by: String(r.by_name), action: String(r.action) }))
  }
}
