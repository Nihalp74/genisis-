import {
  GenesisError, SCHEMA_VERSION, canonical, isSource, passagesOf, sha256,
  type Change, type ConversationObject, type Digests, type Edge, type EventType, type GenesisEvent,
  type GenesisObject, type NoteObject, type PlanObject, type ReviewObject, type RuleObject, type RunObject, type SourceObject, type ProjectObject, type TaskObject,
} from '@genesis/contracts'

export const GENESIS_HASH = '0'.repeat(64)

/** A project in memory: the history plus the state that history produces. */
export interface ProjectState {
  id: string
  events: GenesisEvent[]
  objects: Map<string, GenesisObject>
  edges: Map<string, Edge>
}
export const emptyState = (id: string): ProjectState => ({ id, events: [], objects: new Map(), edges: new Map() })
export const headHash = (s: ProjectState): string => s.events.at(-1)?.hash ?? GENESIS_HASH

const corrupt = (m: string): never => { throw new GenesisError('corrupt', m) }

/** An object as it was at a version, found in the history when it has moved on. */
export function objectAt(s: ProjectState, id: string, version: number): GenesisObject | undefined {
  const now = s.objects.get(id)
  if (now?.version === version) return now
  for (const e of s.events) for (const c of e.changes) if (c.op === 'put' && c.object.id === id && c.object.version === version) return c.object
  return undefined
}
export function sourceAt(s: ProjectState, id: string, version: number): SourceObject | undefined {
  const o = objectAt(s, id, version)
  return isSource(o) ? o : undefined
}

/** The single place where state changes. Commands and restores both go through it. */
export function applyChange(s: ProjectState, c: Change): void {
  if (c.op === 'put') {
    const o = c.object
    const prev = s.objects.get(o.id)
    if (o.projectId !== s.id) corrupt('An item in the history belongs to another project.')
    if (o.version !== (prev?.version ?? 0) + 1) corrupt('An item in the history skips a version.')
    if (prev && prev.kind !== o.kind) corrupt('An item in the history changes its kind.')
    if (o.kind === 'project' && o.id !== s.id) corrupt('The history describes more than one project.')
    s.objects.set(o.id, o)
    return
  }
  const e = c.edge
  const from = s.objects.get(e.from), to = s.objects.get(e.to)
  if (e.projectId !== s.id || !from || !to) return corrupt('A source link points outside the project.')
  if (e.toVersion > to.version) corrupt('A source link points at a version that does not exist.')
  if (s.edges.has(e.id)) corrupt('A source link appears twice.')
  if (e.type === 'accepted_from') {
    if (from.kind !== 'task' || to.kind !== 'plan' || !to.data.items.some(i => i.id === e.locator)) corrupt('A task points at a plan item that does not exist.')
  } else {
    const target = e.type === 'reviews' ? to.kind === 'plan' : isSource(to)
    if (!target || from.kind !== { derived_from: 'task', linked_to: 'task', proposed_from: 'plan', reviews: 'review' }[e.type]) corrupt('A source link joins the wrong kinds of item.')
    if (e.type === 'derived_from' || e.type === 'linked_to') {
      const read = sourceAt(s, e.to, e.toVersion)
      if (!read || !passagesOf(read).some(m => m.id === e.locator)) corrupt('A task points at a passage that does not exist.')
    }
  }
  s.edges.set(e.id, e)
}

const hashEvent = (e: Omit<GenesisEvent, 'hash'>): Promise<string> => sha256(canonical(e))

export interface Env { now(): string; id(prefix: string): string }
export const systemEnv: Env = { now: () => new Date().toISOString(), id: p => `${p}_${crypto.randomUUID()}` }

export async function record(s: ProjectState, env: Env, actor: string, type: EventType, summary: string, changes: Change[]): Promise<void> {
  for (const c of changes) applyChange(s, c)
  const body = { schema: SCHEMA_VERSION, id: env.id('evt'), projectId: s.id, seq: s.events.length + 1, type, actor, at: env.now(), summary, changes, prevHash: headHash(s) }
  s.events.push({ ...body, hash: await hashEvent(body) })
}

/** Rebuilds a project from history alone and checks every link of the hash chain. */
export async function replay(id: string, events: GenesisEvent[]): Promise<ProjectState> {
  const s = emptyState(id)
  for (const e of events) {
    const { hash, ...body } = e
    if (e.projectId !== id || e.seq !== s.events.length + 1 || e.prevHash !== headHash(s)) corrupt(`The history breaks at step ${s.events.length + 1}.`)
    if ((await hashEvent(body)) !== hash) corrupt(`Step ${e.seq} of the history was altered after it was written.`)
    for (const c of e.changes) applyChange(s, c)
    s.events.push(e)
  }
  if (s.objects.get(id)?.kind !== 'project') corrupt('The history does not contain its project.')
  return s
}

const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
export async function digests(s: ProjectState): Promise<Digests> {
  const all = [...s.objects.values()].sort(byId)
  return {
    conversation: await sha256(canonical(all.filter(o => o.kind === 'conversation'))),
    board: await sha256(canonical({ objects: all.filter(o => o.kind !== 'conversation'), edges: [...s.edges.values()].sort(byId) })),
    history: headHash(s),
  }
}

/* ---------- Typed reads ---------- */

const ofKind = <K extends GenesisObject['kind']>(s: ProjectState, k: K) =>
  [...s.objects.values()].filter((o): o is Extract<GenesisObject, { kind: K }> => o.kind === k)
export const projectOf = (s: ProjectState): ProjectObject => {
  const p = s.objects.get(s.id)
  return p?.kind === 'project' ? p : corrupt('The project record is missing.')
}
/** The order things were made in, read from the history. Clocks can tie, or be set back. */
function asMade(s: ProjectState): (a: GenesisObject, b: GenesisObject) => number {
  const at = new Map<string, number>()
  for (const e of s.events) for (const c of e.changes) if (c.op === 'put' && c.object.version === 1) at.set(c.object.id, at.size)
  return (a, b) => at.get(a.id)! - at.get(b.id)!
}
export const conversationsOf = (s: ProjectState): ConversationObject[] => ofKind(s, 'conversation').sort(asMade(s))
export const plansOf = (s: ProjectState): PlanObject[] => ofKind(s, 'plan').sort(asMade(s))
const byOrder = (a: TaskObject, b: TaskObject) => a.data.order - b.data.order || byId(a, b)
export const allTasksOf = (s: ProjectState): TaskObject[] => ofKind(s, 'task').sort(byOrder)
export const tasksOf = (s: ProjectState): TaskObject[] => allTasksOf(s).filter(t => !t.data.removed)
export const notesOf = (s: ProjectState): NoteObject[] => ofKind(s, 'note').sort(asMade(s))
export const reviewsOf = (s: ProjectState): ReviewObject[] => ofKind(s, 'review').sort(asMade(s))
export const rulesOf = (s: ProjectState): RuleObject[] => ofKind(s, 'rule').filter(r => !r.data.removed).sort(asMade(s))
export const runsOf = (s: ProjectState): RunObject[] => ofKind(s, 'run').sort(asMade(s))
