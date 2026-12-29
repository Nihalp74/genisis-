import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { GenesisError, type Edge, type GenesisEvent, type GenesisObject } from '@genesis/contracts'
import type { Append, Profile, ProfileRegistry, ProfileStore } from './types.ts'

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
`]

export class SqliteStore implements ProfileStore {
  #db: DatabaseSync
  constructor(path: string) {
    this.#db = new DatabaseSync(path)
    this.#db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA secure_delete = ON;')
    const v = (this.#db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version
    if (v > MIGRATIONS.length) { this.#db.close(); throw new GenesisError('unsupported', 'This profile was opened by a newer version of Genesis. Update Genesis to use it.') }
    for (let i = v; i < MIGRATIONS.length; i++) this.#tx(() => this.#db.exec(`${MIGRATIONS[i]}; PRAGMA user_version = ${i + 1};`))
  }
  #tx(fn: () => void): void {
    this.#db.exec('BEGIN IMMEDIATE')
    try { fn(); this.#db.exec('COMMIT') } catch (e) { this.#db.exec('ROLLBACK'); throw e }
  }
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

/** One file per profile, so profiles share nothing but the folder. */
export class SqliteRegistry implements ProfileRegistry {
  #dir: string
  #db: DatabaseSync
  #open = new Map<string, SqliteStore>()
  constructor(dir: string) {
    this.#dir = dir
    mkdirSync(dir, { recursive: true })
    this.#db = new DatabaseSync(join(dir, 'profiles.sqlite'))
    this.#db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; CREATE TABLE IF NOT EXISTS profile (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL) STRICT;')
  }
  async list() {
    return (this.#db.prepare('SELECT id, name, created_at AS createdAt FROM profile ORDER BY rowid').all() as unknown as Profile[]).map(p => ({ ...p }))
  }
  async create(p: Profile) { this.#db.prepare('INSERT INTO profile (id, name, created_at) VALUES (?, ?, ?)').run(p.id, p.name, p.createdAt) }
  async open(id: string) {
    let s = this.#open.get(id)
    if (s) return s
    // The id becomes a file name, so only ids this registry issued are accepted.
    if (!this.#db.prepare('SELECT 1 FROM profile WHERE id = ?').get(id)) throw new GenesisError('not-found', 'That profile does not exist.')
    s = new SqliteStore(join(this.#dir, `${id}.sqlite`))
    this.#open.set(id, s)
    return s
  }
  async close() { for (const s of this.#open.values()) await s.close(); this.#open.clear(); this.#db.close() }
}
