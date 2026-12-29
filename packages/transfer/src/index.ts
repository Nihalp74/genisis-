export * from './seal.ts'
import {
  EXPORT_FORMAT, GenesisError, SCHEMA_VERSION, canonical, checkExport, isSource, passagesOf,
  type Digests, type ProjectExport,
} from '@genesis/contracts'
import { digests, headHash, progressOf, projectOf, replay, type Progress, type ProjectState } from '@genesis/kernel'
import type { ProfileStore } from '@genesis/storage/types'

export async function loadState(store: ProfileStore, id: string): Promise<ProjectState | null> {
  const p = await store.load(id)
  return p && { id, events: p.events, objects: new Map(p.objects.map(o => [o.id, o])), edges: new Map(p.edges.map(e => [e.id, e])) }
}

export async function exportProject(s: ProjectState, appVersion: string, exportedAt: string): Promise<ProjectExport> {
  return {
    format: EXPORT_FORMAT, schemaVersion: SCHEMA_VERSION, appVersion, exportedAt,
    project: { id: s.id, title: projectOf(s).data.title }, digests: await digests(s),
    events: s.events, objects: [...s.objects.values()], edges: [...s.edges.values()],
  }
}

/** Checks a file completely without storing any of it. */
async function verify(raw: unknown): Promise<{ file: ProjectExport; state: ProjectState }> {
  const file = checkExport(raw)
  const state = await replay(file.project.id, file.events)
  const sorted = (xs: { id: string }[]) => canonical([...xs].sort((a, b) => (a.id < b.id ? -1 : 1)))
  if (sorted(file.objects) !== sorted([...state.objects.values()]) || sorted(file.edges) !== sorted([...state.edges.values()])) throw new GenesisError('corrupt', 'The board in this file does not match its own history. The file was altered.')
  if (canonical(await digests(state)) !== canonical(file.digests)) throw new GenesisError('corrupt', 'The fingerprints in this file do not match its contents.')
  if (file.project.title !== projectOf(state).data.title) throw new GenesisError('corrupt', 'The project name in this file does not match its history.')
  return { file, state }
}

/**
 * new: not in this profile. same: identical. ahead: the file continues what is here.
 * behind: what is here continues the file. diverged: both changed separately.
 */
export type Relation = 'new' | 'same' | 'ahead' | 'behind' | 'diverged'
export interface Inspection {
  title: string; exportedAt: string; appVersion: string; relation: Relation
  messages: number; tasks: number; events: number; newEvents: number; progress: Progress
}

async function relate(store: ProfileStore, incoming: ProjectState): Promise<{ relation: Relation; local: ProjectState | null }> {
  const local = await loadState(store, incoming.id)
  if (!local) return { relation: 'new', local }
  const a = local.events.length, b = incoming.events.length
  const shared = Math.min(a, b)
  if (local.events[shared - 1]?.hash !== incoming.events[shared - 1]?.hash) return { relation: 'diverged', local }
  return { relation: a === b ? 'same' : b > a ? 'ahead' : 'behind', local }
}

export async function inspect(store: ProfileStore, raw: unknown): Promise<Inspection> {
  const { file, state } = await verify(raw)
  const { relation, local } = await relate(store, state)
  let messages = 0
  for (const o of state.objects.values()) if (isSource(o)) messages += passagesOf(o).length
  const progress = progressOf(state)
  return {
    title: file.project.title, exportedAt: file.exportedAt, appVersion: file.appVersion, relation,
    messages, tasks: progress.total, events: state.events.length, newEvents: Math.max(0, state.events.length - (local?.events.length ?? 0)), progress,
  }
}

/** Rebuilds every project in a store from its history and compares. Used on backups, where a silent fault would matter most. */
export async function checkStore(store: ProfileStore): Promise<void> {
  for (const id of await store.projectIds()) {
    const s = await loadState(store, id)
    if (!s || canonical(await digests(await replay(id, s.events))) !== canonical(await digests(s))) throw new GenesisError('corrupt', 'A project does not match its own history.')
  }
}

export interface RestoreReceipt { projectId: string; title: string; relation: Relation; agrees: Record<keyof Digests, boolean> }

export async function restore(store: ProfileStore, raw: unknown): Promise<RestoreReceipt> {
  const { file, state } = await verify(raw)
  const { relation, local } = await relate(store, state)
  if (relation === 'diverged') throw new GenesisError('conflict', 'This project changed here and in the file separately. Restore the file into another workspace to keep both.')
  if (relation === 'behind') throw new GenesisError('conflict', 'This workspace already has a newer version of the project, so nothing was changed.')
  if (relation !== 'same') {
    const from = local?.events.length ?? 0
    const before = new Map([...(local?.objects ?? [])].map(([id, o]) => [id, o.version]))
    await store.append({
      projectId: state.id, expectedSeq: from, events: state.events.slice(from),
      objects: [...state.objects.values()].filter(o => o.version !== before.get(o.id)),
      edges: [...state.edges.values()].filter(e => !local?.edges.has(e.id)),
    })
  }
  // Read back what was stored and compare that, not the copy still in memory.
  const stored = await loadState(store, state.id)
  if (!stored) throw new GenesisError('internal', 'The restored project could not be read back.')
  const got = await digests(stored)
  const rebuilt = await digests(await replay(stored.id, stored.events))
  const ok = (k: keyof Digests) => got[k] === file.digests[k] && rebuilt[k] === file.digests[k]
  return { projectId: state.id, title: file.project.title, relation, agrees: { conversation: ok('conversation'), board: ok('board'), history: ok('history') && headHash(stored) === file.digests.history } }
}
