import type { Edge, GenesisEvent, GenesisObject } from '@genesis/contracts'

export interface StoredProject { events: GenesisEvent[]; objects: GenesisObject[]; edges: Edge[] }

/** One append is one atomic unit: every row lands, or none does. */
export interface Append {
  projectId: string
  /** Last event number the writer saw. 0 creates the project. Any other head is a conflict. */
  expectedSeq: number
  events: GenesisEvent[]
  objects: GenesisObject[]
  edges: Edge[]
}

export interface ProfileStore {
  projectIds(): Promise<string[]>
  load(projectId: string): Promise<StoredProject | null>
  append(a: Append): Promise<void>
  /** Removes the content and its history. */
  remove(projectId: string): Promise<void>
  getMeta(key: string): Promise<unknown>
  setMeta(key: string, value: unknown): Promise<void>
  close(): Promise<void>
}

export interface Profile { id: string; name: string; createdAt: string }
export interface ProfileRegistry {
  list(): Promise<Profile[]>
  create(p: Profile): Promise<void>
  rename(id: string, name: string): Promise<void>
  /** Deletes the workspace and everything in it. */
  remove(id: string): Promise<void>
  open(id: string): Promise<ProfileStore>
  close(): Promise<void>
}
