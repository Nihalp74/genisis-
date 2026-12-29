import { GenesisError, type Edge, type GenesisEvent, type GenesisObject } from '@genesis/contracts'
import type { Append, Profile, ProfileRegistry, ProfileStore } from './types.ts'

const done = <T>(r: IDBRequest<T>): Promise<T> => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error) })
const finished = (t: IDBTransaction): Promise<void> => new Promise((ok, no) => {
  t.oncomplete = () => ok()
  t.onabort = () => no(t.error ?? new Error('The browser stopped the save.'))
})
function openDb(name: string, upgrade: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  const r = indexedDB.open(name, 1)
  r.onupgradeneeded = () => upgrade(r.result)
  return done(r)
}

export class IndexedDbStore implements ProfileStore {
  #db: IDBDatabase
  private constructor(db: IDBDatabase) { this.#db = db; db.onversionchange = () => db.close() }
  static async open(name: string) {
    return new IndexedDbStore(await openDb(name, db => {
      db.createObjectStore('project', { keyPath: 'id' })
      db.createObjectStore('event', { keyPath: ['projectId', 'seq'] })
      db.createObjectStore('object', { keyPath: 'id' }).createIndex('project', 'projectId')
      db.createObjectStore('edge', { keyPath: 'id' }).createIndex('project', 'projectId')
      db.createObjectStore('meta')
    }))
  }
  #range(id: string) { return IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER]) }
  async projectIds() { return (await done(this.#db.transaction('project').objectStore('project').getAllKeys())) as string[] }
  async load(id: string) {
    const t = this.#db.transaction(['project', 'event', 'object', 'edge'])
    const [head, events, objects, edges] = await Promise.all([
      done(t.objectStore('project').get(id)), done(t.objectStore('event').getAll(this.#range(id))),
      done(t.objectStore('object').index('project').getAll(id)), done(t.objectStore('edge').index('project').getAll(id)),
    ])
    return head ? { events: events as GenesisEvent[], objects: objects as GenesisObject[], edges: edges as Edge[] } : null
  }
  async append(a: Append) {
    const t = this.#db.transaction(['project', 'event', 'object', 'edge'], 'readwrite', { durability: 'strict' })
    const end = finished(t)
    let refused: GenesisError | undefined
    const stop = (e: GenesisError) => { if (!refused) { refused = e; t.abort() } }
    const head = t.objectStore('project').get(a.projectId)
    head.onsuccess = () => {
      if (((head.result as { head: number } | undefined)?.head ?? 0) !== a.expectedSeq) return stop(new GenesisError('conflict', 'The project changed in the meantime.'))
      t.objectStore('project').put({ id: a.projectId, head: a.expectedSeq + a.events.length })
      for (const e of a.events) t.objectStore('event').add(e)
      for (const o of a.objects) {
        const old = t.objectStore('object').get(o.id)
        old.onsuccess = () => {
          const prev = old.result as GenesisObject | undefined
          if (prev && prev.projectId !== a.projectId) return stop(new GenesisError('denied', 'That item belongs to another project.'))
          if (!refused) t.objectStore('object').put(o)
        }
      }
      for (const e of a.edges) t.objectStore('edge').add(e)
    }
    try { await end } catch (e) { throw refused ?? e }
  }
  async remove(id: string) {
    const t = this.#db.transaction(['project', 'event', 'object', 'edge'], 'readwrite')
    const end = finished(t)
    t.objectStore('project').delete(id)
    t.objectStore('event').delete(this.#range(id))
    for (const s of ['object', 'edge']) {
      const keys = t.objectStore(s).index('project').getAllKeys(id)
      keys.onsuccess = () => { for (const k of keys.result) t.objectStore(s).delete(k) }
    }
    await end
  }
  async getMeta(k: string) { return done(this.#db.transaction('meta').objectStore('meta').get(k)) as Promise<unknown> }
  async setMeta(k: string, v: unknown) {
    const t = this.#db.transaction('meta', 'readwrite')
    const end = finished(t)
    t.objectStore('meta').put(v, k)
    await end
  }
  async close() { this.#db.close() }
}

export class IndexedDbRegistry implements ProfileRegistry {
  #db: IDBDatabase
  #open = new Map<string, Promise<IndexedDbStore>>()
  private constructor(db: IDBDatabase) { this.#db = db }
  static async open() {
    return new IndexedDbRegistry(await openDb('genesis', db => { db.createObjectStore('profile', { keyPath: 'id' }) }))
  }
  async list() {
    const all = (await done(this.#db.transaction('profile').objectStore('profile').getAll())) as Profile[]
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }
  async create(p: Profile) {
    const t = this.#db.transaction('profile', 'readwrite')
    const end = finished(t)
    t.objectStore('profile').add(p)
    await end
  }
  async rename(id: string, name: string) {
    const t = this.#db.transaction('profile', 'readwrite')
    const end = finished(t)
    const old = t.objectStore('profile').get(id)
    old.onsuccess = () => { if (old.result) t.objectStore('profile').put({ ...(old.result as Profile), name }) }
    await end
  }
  async remove(id: string) {
    const t = this.#db.transaction('profile', 'readwrite')
    const end = finished(t)
    t.objectStore('profile').delete(id)
    await end
    await (await this.#open.get(id))?.close()
    this.#open.delete(id)
    await done(indexedDB.deleteDatabase(`genesis-${id}`))
  }
  async open(id: string) {
    if (!(await this.list()).some(p => p.id === id)) throw new GenesisError('not-found', 'That workspace does not exist.')
    let s = this.#open.get(id)
    if (!s) { s = IndexedDbStore.open(`genesis-${id}`); this.#open.set(id, s) }
    return s
  }
  async close() { for (const s of this.#open.values()) await (await s).close(); this.#db.close() }
}
