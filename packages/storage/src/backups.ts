import { copyFileSync, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { GenesisError } from '@genesis/contracts'
import { SqliteStore, type SqliteRegistry } from './sqlite.ts'
import type { ProfileStore } from './types.ts'

export interface BackupInfo { id: string; madeAt: string; bytes: number }
export interface BackupService {
  list(workspaceId: string): Promise<BackupInfo[]>
  make(workspaceId: string): Promise<BackupInfo>
  /** Checks the backup, then puts it at the place a new workspace will open from. */
  restoreInto(workspaceId: string, backupId: string, newWorkspaceId: string): Promise<void>
  forget(workspaceId: string, projectId: string): Promise<void>
  forgetAll(workspaceId: string): Promise<void>
}
const KEEP = 7
const NAME = /^\d{8}T\d{9}Z$/

/** Complete copies of each workspace, checked when they are made. The newest seven that differ are kept. */
export class SqliteBackups implements BackupService {
  #registry: SqliteRegistry
  #dir: string
  #check: (s: ProfileStore) => Promise<void>
  #now: () => number
  constructor(registry: SqliteRegistry, dir: string, check: (s: ProfileStore) => Promise<void>, now: () => number = Date.now) {
    this.#registry = registry; this.#dir = dir; this.#check = check; this.#now = now
  }
  #folder(w: string) { const d = join(this.#dir, w); mkdirSync(d, { recursive: true, mode: 0o700 }); return d }
  #ids(w: string) { return readdirSync(this.#folder(w)).filter(f => f.endsWith('.sqlite')).map(f => f.slice(0, -7)).filter(f => NAME.test(f)).sort().reverse() }
  #info(w: string, id: string): BackupInfo {
    const at = id.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(\d{3})Z$/, '$1-$2-$3T$4:$5:$6.$7Z')
    return { id, madeAt: at, bytes: statSync(join(this.#folder(w), `${id}.sqlite`)).size }
  }
  async #sound(path: string): Promise<void> {
    const s = new SqliteStore(path)
    try {
      const faults = s.faults()
      if (faults.length) throw new GenesisError('corrupt', `The backup is damaged: ${faults[0]}`)
      await this.#check(s)
    } finally { await s.close() }
  }
  async list(w: string) { return this.#ids(w).map(id => this.#info(w, id)) }
  async make(w: string): Promise<BackupInfo> {
    const store = await this.#registry.open(w), folder = this.#folder(w)
    const id = new Date(this.#now()).toISOString().replace(/[-:.]/g, '')
    const part = join(folder, `${id}.part`)
    rmSync(part, { force: true })
    try { store.copyTo(part); await this.#sound(part) } catch (e) { rmSync(part, { force: true }); throw e }
    renameSync(part, join(folder, `${id}.sqlite`))
    for (const old of this.#ids(w).slice(KEEP)) rmSync(join(folder, `${old}.sqlite`))
    return this.#info(w, id)
  }
  /** Backs up every workspace that changed since its last backup, at most once a day. Returns what could not be backed up. */
  async daily(): Promise<{ made: string[]; failed: { workspaceId: string; error: unknown }[] }> {
    const made: string[] = [], failed: { workspaceId: string; error: unknown }[] = []
    for (const { id } of await this.#registry.list()) {
      try {
        const last = this.#ids(id)[0]
        if (last && this.#now() - Date.parse(this.#info(id, last).madeAt) < 86_400_000) continue
        const heads = (await this.#registry.open(id)).heads()
        if (heads === '[]' && !last) continue
        if (last) { const old = new SqliteStore(join(this.#folder(id), `${last}.sqlite`)); const same = old.heads() === heads; await old.close(); if (same) continue }
        await this.make(id)
        made.push(id)
      } catch (error) { failed.push({ workspaceId: id, error }) }
    }
    const people = join(this.#dir, 'accounts.sqlite'), part = `${people}.part`
    mkdirSync(this.#dir, { recursive: true, mode: 0o700 })
    rmSync(part, { force: true })
    this.#registry.db.prepare('VACUUM INTO ?').run(part)
    renameSync(part, people)
    return { made, failed }
  }
  async restoreInto(w: string, backupId: string, target: string) {
    if (!this.#ids(w).includes(backupId)) throw new GenesisError('not-found', 'That backup does not exist.')
    const to = this.#registry.file(target)
    if (existsSync(to)) throw new GenesisError('conflict', 'That workspace already has data.')
    copyFileSync(join(this.#folder(w), `${backupId}.sqlite`), to)
    try { await this.#sound(to) } catch (e) { for (const x of ['', '-wal', '-shm']) rmSync(to + x, { force: true }); throw e }
  }
  async forgetAll(w: string) { if (/^prof_[\w-]+$/.test(w)) rmSync(join(this.#dir, w), { recursive: true, force: true }) }
  /** Deletion reaches backups too, or a deleted conversation would live on in them. */
  async forget(w: string, projectId: string) {
    for (const id of this.#ids(w)) {
      const s = new SqliteStore(join(this.#folder(w), `${id}.sqlite`))
      try { if ((await s.projectIds()).includes(projectId)) { await s.remove(projectId); s.compact() } } finally { await s.close() }
    }
  }
}
