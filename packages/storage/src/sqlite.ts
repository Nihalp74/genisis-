import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { GenesisError, type Edge, type GenesisEvent, type GenesisObject } from '@genesis/contracts'
import type { Append, Profile, ProfileRegistry, ProfileStore } from './types.ts'

export function transact(db: DatabaseSync, fn: () => void): void {
  db.exec('BEGIN IMMEDIATE')
  try { fn(); db.exec('COMMIT') } catch (e) { db.exec('ROLLBACK'); throw e }
}
/** Brings a database up to date in whole steps, keeping a copy of the old one beside it first. */
export function migrate(db: DatabaseSync, path: string, steps: string[]): void {
  db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON;')
  const v = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
  if (v > steps.length) { db.close(); throw new GenesisError('unsupported', 'This data was written by a newer version of Genesis. Install the newer version to use it.') }
  if (v === steps.length) return
  const used = db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table'").get() !== undefined
  const copy = `${path}.before-update-${v}`
  if (used && !existsSync(copy)) db.prepare('VACUUM INTO ?').run(copy)
  // Rebuilding a table others point at would cascade, so links are checked at the end of each step instead.
  db.exec('PRAGMA foreign_keys = OFF')
  for (let i = v; i < steps.length; i++) transact(db, () => {
    db.exec(`${steps[i]}; PRAGMA user_version = ${i + 1};`)
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new GenesisError('corrupt', 'The update found broken links, so nothing was changed.')
  })
  db.exec('PRAGMA foreign_keys = ON')
}

const MIGRATIONS = [`
  CREATE TABLE project (id TEXT PRIMARY KEY, head INTEGER NOT NULL) STRICT;
  CREATE TABLE event (
    project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE, seq INTEGER NOT NULL CHECK (seq > 0),
    id TEXT NOT NULL UNIQUE, hash TEXT NOT NULL, body TEXT NOT NULL CHECK (json_valid(body)),
    PRIMARY KEY (project_id, seq)) STRICT;
  CREATE TABLE object (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('project','conversation','plan','task')),
    version INTEGER NOT NULL CHECK (version > 0), body TEXT NOT NULL CHECK (json_valid(body))) STRICT;
  CREATE INDEX object_project ON object(project_id);
  CREATE TABLE edge (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE, type TEXT NOT NULL,
    from_id TEXT NOT NULL REFERENCES object(id) ON DELETE CASCADE, to_id TEXT NOT NULL REFERENCES object(id) ON DELETE CASCADE,
    body TEXT NOT NULL CHECK (json_valid(body))) STRICT;
  CREATE INDEX edge_project ON edge(project_id);
  CREATE TABLE meta (key TEXT PRIMARY KEY, body TEXT NOT NULL CHECK (json_valid(body))) STRICT;
`, `
  -- Kinds are checked by the contracts, so a new kind no longer needs a new table.
  CREATE TABLE object_new (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES project(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, version INTEGER NOT NULL CHECK (version > 0), body TEXT NOT NULL CHECK (json_valid(body))) STRICT;
  INSERT INTO object_new SELECT id, project_id, kind, version, body FROM object ORDER BY rowid;
  DROP TABLE object;
  ALTER TABLE object_new RENAME TO object;
  CREATE INDEX object_project ON object(project_id);
`]

export class SqliteStore implements ProfileStore {
  #db: DatabaseSync
  #path: string
  constructor(path: string) {
    this.#path = path
    this.#db = new DatabaseSync(path)
    migrate(this.#db, path, MIGRATIONS)
  }
  #tx(fn: () => void): void { transact(this.#db, fn) }
  /** Writes a complete, consistent copy to a new file while the store stays open. */
  copyTo(path: string): void { this.#db.prepare('VACUUM INTO ?').run(path) }
  /** Problems SQLite itself can see. Empty means sound. */
  faults(): string[] {
    const rows = this.#db.prepare('PRAGMA integrity_check').all() as { integrity_check: string }[]
    const broken = this.#db.prepare('PRAGMA foreign_key_check').all()
    return [...rows.map(r => r.integrity_check).filter(x => x !== 'ok'), ...(broken.length ? [`${broken.length} broken links`] : [])]
  }
  /** Changes whenever any project does. */
  heads(): string { return JSON.stringify(this.#db.prepare('SELECT id, head FROM project ORDER BY id').all()) }
  /** After a removal, rebuilds the file so nothing of the removed rows is left in free space. */
  compact(): void { this.#db.exec('VACUUM') }
  #bodies<T>(sql: string, id: string): T[] {
    return (this.#db.prepare(sql).all(id) as { body: string }[]).map(r => JSON.parse(r.body) as T)
  }
  async projectIds() { return (this.#db.prepare('SELECT id FROM project ORDER BY rowid').all() as { id: string }[]).map(r => r.id) }
  async load(id: string) {
    if (!this.#db.prepare('SELECT 1 FROM project WHERE id = ?').get(id)) return null
    return {
      events: this.#bodies<GenesisEvent>('SELECT body FROM event WHERE project_id = ? ORDER BY seq', id),
      objects: this.#bodies<GenesisObject>('SELECT body FROM object WHERE project_id = ? ORDER BY rowid', id),
      edges: this.#bodies<Edge>('SELECT body FROM edge WHERE project_id = ? ORDER BY rowid', id),
    }
  }
  async append(a: Append) {
    this.#tx(() => {
      const row = this.#db.prepare('SELECT head FROM project WHERE id = ?').get(a.projectId) as { head: number } | undefined
      if ((row?.head ?? 0) !== a.expectedSeq) throw new GenesisError('conflict', 'The project changed in the meantime.')
      this.#db.prepare('INSERT INTO project (id, head) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET head = excluded.head').run(a.projectId, a.expectedSeq + a.events.length)
      const ev = this.#db.prepare('INSERT INTO event (project_id, seq, id, hash, body) VALUES (?, ?, ?, ?, ?)')
      for (const e of a.events) ev.run(a.projectId, e.seq, e.id, e.hash, JSON.stringify(e))
      const ob = this.#db.prepare(`INSERT INTO object (id, project_id, kind, version, body) VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET version = excluded.version, body = excluded.body WHERE object.project_id = excluded.project_id`)
      for (const o of a.objects) if (ob.run(o.id, a.projectId, o.kind, o.version, JSON.stringify(o)).changes !== 1) throw new GenesisError('denied', 'That item belongs to another project.')
      const ed = this.#db.prepare('INSERT INTO edge (id, project_id, type, from_id, to_id, body) VALUES (?, ?, ?, ?, ?, ?)')
      for (const e of a.edges) ed.run(e.id, a.projectId, e.type, e.from, e.to, JSON.stringify(e))
    })
  }
  async remove(id: string) {
    this.#tx(() => { this.#db.prepare('DELETE FROM project WHERE id = ?').run(id) })
    this.#db.exec('PRAGMA wal_checkpoint(TRUNCATE)')
    // Copies made before an update still hold the project, so they go with it.
    for (let v = 0; v < MIGRATIONS.length; v++) rmSync(`${this.#path}.before-update-${v}`, { force: true })
  }
  async getMeta(k: string) {
    const r = this.#db.prepare('SELECT body FROM meta WHERE key = ?').get(k) as { body: string } | undefined
    return r ? (JSON.parse(r.body) as unknown) : undefined
  }
  async setMeta(k: string, v: unknown) {
    this.#db.prepare('INSERT INTO meta (key, body) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET body = excluded.body').run(k, JSON.stringify(v))
  }
  async close() { this.#db.close() }
}

const REGISTRY = [`
  CREATE TABLE IF NOT EXISTS profile (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
`, `
  CREATE TABLE account (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, name_key TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;
  CREATE TABLE session (
    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
    device TEXT NOT NULL, created_at INTEGER NOT NULL, seen_at INTEGER NOT NULL, expires_at INTEGER NOT NULL) STRICT;
  CREATE INDEX session_account ON session(account_id);
  CREATE TABLE member (
    profile_id TEXT NOT NULL REFERENCES profile(id) ON DELETE CASCADE, account_id TEXT NOT NULL REFERENCES account(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('owner','member','reviewer')), can_export INTEGER NOT NULL CHECK (can_export IN (0,1)),
    PRIMARY KEY (profile_id, account_id)) STRICT;
  CREATE INDEX member_account ON member(account_id);
  CREATE TABLE code (
    code_hash TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK (kind IN ('invite','recovery')), expires_at INTEGER NOT NULL,
    profile_id TEXT REFERENCES profile(id) ON DELETE CASCADE, role TEXT, can_export INTEGER,
    account_id TEXT REFERENCES account(id) ON DELETE CASCADE) STRICT;
  CREATE TABLE log (
    id INTEGER PRIMARY KEY, at TEXT NOT NULL, profile_id TEXT REFERENCES profile(id) ON DELETE CASCADE,
    by_name TEXT NOT NULL, action TEXT NOT NULL) STRICT;
  CREATE INDEX log_profile ON log(profile_id, id);
`]

/** One file per workspace, so workspaces share nothing but the folder. */
export class SqliteRegistry implements ProfileRegistry {
  #dir: string
  /** Shared with the account directory, which lives in the same file. */
  readonly db: DatabaseSync
  #open = new Map<string, SqliteStore>()
  constructor(dir: string) {
    this.#dir = dir
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const path = join(dir, 'profiles.sqlite')
    this.db = new DatabaseSync(path)
    migrate(this.db, path, REGISTRY)
  }
  async list() {
    return (this.db.prepare('SELECT id, name, created_at AS createdAt FROM profile ORDER BY rowid').all() as unknown as Profile[]).map(p => ({ ...p }))
  }
  async rename(id: string, name: string) { this.db.prepare('UPDATE profile SET name = ? WHERE id = ?').run(name, id) }
  async remove(id: string) {
    await this.#open.get(id)?.close()
    this.#open.delete(id)
    this.db.prepare('DELETE FROM profile WHERE id = ?').run(id)
    for (const x of ['', '-wal', '-shm', ...MIGRATIONS.map((_, v) => `.before-update-${v}`)]) rmSync(this.file(id) + x, { force: true })
  }
  file(id: string) { return join(this.#dir, `${id}.sqlite`) }
  async create(p: Profile) { this.db.prepare('INSERT INTO profile (id, name, created_at) VALUES (?, ?, ?)').run(p.id, p.name, p.createdAt) }
  async open(id: string): Promise<SqliteStore> {
    let s = this.#open.get(id)
    if (s) return s
    // The id becomes a file name, so only ids this registry issued are accepted.
    if (!this.db.prepare('SELECT 1 FROM profile WHERE id = ?').get(id)) throw new GenesisError('not-found', 'That workspace does not exist.')
    s = new SqliteStore(this.file(id))
    this.#open.set(id, s)
    return s
  }
  async close() { for (const s of this.#open.values()) await s.close(); this.#open.clear(); this.db.close() }
}
