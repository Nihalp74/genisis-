import { GenesisError } from '@genesis/contracts'
import type { Append, Profile, ProfileRegistry, ProfileStore, StoredProject } from './types.ts'

export class MemoryStore implements ProfileStore {
  #projects = new Map<string, StoredProject>()
  #meta = new Map<string, unknown>()
  async projectIds() { return [...this.#projects.keys()] }
  async load(id: string) { const p = this.#projects.get(id); return p ? structuredClone(p) : null }
  async append(a: Append) {
    const old = this.#projects.get(a.projectId) ?? { events: [], objects: [], edges: [] }
    if (old.events.length !== a.expectedSeq) throw new GenesisError('conflict', 'The project changed in the meantime.')
    const objects = new Map(old.objects.map(o => [o.id, o]))
    for (const o of a.objects) objects.set(o.id, o)
    this.#projects.set(a.projectId, structuredClone({ events: [...old.events, ...a.events], objects: [...objects.values()], edges: [...old.edges, ...a.edges] }))
  }
  async remove(id: string) { this.#projects.delete(id) }
  async getMeta(k: string) { return structuredClone(this.#meta.get(k)) }
  async setMeta(k: string, v: unknown) { this.#meta.set(k, structuredClone(v)) }
  async close() {}
}

export class MemoryRegistry implements ProfileRegistry {
  #profiles: Profile[] = []
  #stores = new Map<string, MemoryStore>()
  async list() { return [...this.#profiles] }
  async create(p: Profile) { this.#profiles.push(p); this.#stores.set(p.id, new MemoryStore()) }
  async rename(id: string, name: string) { this.#profiles = this.#profiles.map(p => (p.id === id ? { ...p, name } : p)) }
  async remove(id: string) { this.#profiles = this.#profiles.filter(p => p.id !== id); this.#stores.delete(id) }
  async open(id: string) {
    const s = this.#stores.get(id)
    if (!s) throw new GenesisError('not-found', 'That workspace does not exist.')
    return s
  }
  async close() {}
}
