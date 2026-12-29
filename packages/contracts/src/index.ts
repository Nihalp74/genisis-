/** Shared contracts. Every other package depends on this one; it depends on nothing. */

export const SCHEMA_VERSION = 1
export const EXPORT_FORMAT = 'genesis.project'

export const LIMITS = {
  title: 200,
  messages: 5000,
  messageText: 20_000,
  conversationText: 2_000_000,
  planItems: 100,
} as const

export type TaskStatus = 'todo' | 'doing' | 'done'
export const TASK_STATUSES: readonly TaskStatus[] = ['todo', 'doing', 'done']

export interface Message { id: string; speaker: string; text: string; sentAt?: string }
export interface ConversationSource { kind: 'paste' | 'file' | 'sample'; name?: string }

export interface ProjectData { title: string }
export interface ConversationData { title: string; source: ConversationSource; messages: Message[] }
export interface PlanItem {
  id: string
  title: string
  /** Message this item came from, or null when the plan's author named none. */
  messageId: string | null
  quote: string
  /** Why it was proposed, in words a person can check. */
  reason: string
  state: 'open' | 'accepted'
  taskId?: string
}
/** offline-rules is a fixed set of text rules. It is never a model. */
export type PlanOrigin = 'offline-rules' | 'manual-import'
export interface PlanData { conversationId: string; conversationVersion: number; origin: PlanOrigin; goal: string; items: PlanItem[] }
export interface TaskData { title: string; status: TaskStatus; order: number }

interface Base<K extends string, D> {
  id: string; projectId: string; kind: K; version: number
  createdAt: string; updatedAt: string; data: D
}
export type ProjectObject = Base<'project', ProjectData>
export type ConversationObject = Base<'conversation', ConversationData>
export type PlanObject = Base<'plan', PlanData>
export type TaskObject = Base<'task', TaskData>
export type GenesisObject = ProjectObject | ConversationObject | PlanObject | TaskObject

/** derived_from points at a message in a conversation; accepted_from at an item in a plan. */
export type EdgeType = 'proposed_from' | 'derived_from' | 'accepted_from'
export interface Edge {
  id: string; projectId: string; type: EdgeType
  from: string; to: string
  /** The version of the target that was read when the edge was made. */
  toVersion: number
  /** Message id or plan item id inside the target. */
  locator?: string
}

export type Change = { op: 'put'; object: GenesisObject } | { op: 'link'; edge: Edge }

export type EventType =
  | 'project.created' | 'project.renamed' | 'conversation.collected' | 'plan.proposed'
  | 'plan.accepted' | 'task.added' | 'task.renamed' | 'task.moved'
export const EVENT_TYPES: readonly EventType[] = [
  'project.created', 'project.renamed', 'conversation.collected', 'plan.proposed',
  'plan.accepted', 'task.added', 'task.renamed', 'task.moved',
]

export interface GenesisEvent {
  schema: number; id: string; projectId: string; seq: number
  type: EventType; actor: string; at: string; summary: string
  changes: Change[]; prevHash: string; hash: string
}

export interface Digests { conversation: string; board: string; history: string }

export interface ProjectExport {
  format: typeof EXPORT_FORMAT; schemaVersion: number
  appVersion: string; exportedAt: string
  project: { id: string; title: string }
  digests: Digests
  events: GenesisEvent[]
  objects: GenesisObject[]
  edges: Edge[]
}

export type ErrorCode = 'invalid' | 'not-found' | 'conflict' | 'denied' | 'corrupt' | 'unsupported' | 'signed-out' | 'offline' | 'internal'
export class GenesisError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message: string) { super(message); this.name = 'GenesisError'; this.code = code }
}

/* ---------- Validation of untrusted input ---------- */

type Rec = Record<string, unknown>
const bad = (path: string, want: string): never => { throw new GenesisError('invalid', `${path} should be ${want}.`) }

export function record(v: unknown, path: string): Rec {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : bad(path, 'an object')
}
export function text(v: unknown, path: string, max: number = LIMITS.title, min = 1): string {
  if (typeof v !== 'string') return bad(path, 'text')
  if (v.length < min) return bad(path, 'filled in')
  return v.length <= max ? v : bad(path, `at most ${max} characters`)
}
export function int(v: unknown, path: string, min = 0): number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min ? v : bad(path, `a whole number of at least ${min}`)
}
export function list(v: unknown, path: string, max = 1_000_000): unknown[] {
  if (!Array.isArray(v)) return bad(path, 'a list')
  return v.length <= max ? v : bad(path, `a list of at most ${max}`)
}
export function oneOf<T extends string>(v: unknown, options: readonly T[], path: string): T {
  return options.includes(v as T) ? (v as T) : bad(path, `one of ${options.join(', ')}`)
}
const ID = /^[a-z]+_[A-Za-z0-9-]{1,80}$/
export function id(v: unknown, path: string): string {
  return typeof v === 'string' && ID.test(v) ? v : bad(path, 'a Genesis id')
}
function when(v: unknown, path: string): string {
  return typeof v === 'string' && v.length < 40 && !Number.isNaN(Date.parse(v)) ? v : bad(path, 'a date')
}
function onlyKeys(r: Rec, keys: string[], path: string): void {
  for (const k of Object.keys(r)) if (!keys.includes(k)) throw new GenesisError('unsupported', `${path} has a field this version does not know: ${k.slice(0, 40)}.`)
}

export function checkMessages(v: unknown, path = 'Messages'): Message[] {
  let total = 0
  const seen = new Set<string>()
  const out = list(v, path, LIMITS.messages).map((m, i) => {
    const p = `${path} ${i + 1}`
    const r = record(m, p)
    onlyKeys(r, ['id', 'speaker', 'text', 'sentAt'], p)
    const msg: Message = { id: id(r.id, `${p} id`), speaker: text(r.speaker, `${p} speaker`, 100), text: text(r.text, `${p} text`, LIMITS.messageText) }
    if (r.sentAt !== undefined) msg.sentAt = text(r.sentAt, `${p} time`, 60)
    if (seen.has(msg.id)) bad(`${p} id`, 'unique')
    seen.add(msg.id)
    total += msg.text.length
    return msg
  })
  if (out.length === 0) bad(path, 'at least one message')
  if (total > LIMITS.conversationText) bad(path, `at most ${LIMITS.conversationText} characters in total`)
  return out
}

export function checkSource(v: unknown): ConversationSource {
  const r = record(v, 'Source')
  onlyKeys(r, ['kind', 'name'], 'Source')
  const s: ConversationSource = { kind: oneOf(r.kind, ['paste', 'file', 'sample'] as const, 'Source kind') }
  if (r.name !== undefined) s.name = text(r.name, 'Source name')
  return s
}

function checkPlanItem(v: unknown, p: string): PlanItem {
  const r = record(v, p)
  onlyKeys(r, ['id', 'title', 'messageId', 'quote', 'reason', 'state', 'taskId'], p)
  const item: PlanItem = {
    id: id(r.id, `${p} id`), title: text(r.title, `${p} title`),
    messageId: r.messageId === null ? null : id(r.messageId, `${p} message`),
    quote: text(r.quote, `${p} quote`, LIMITS.messageText, 0), reason: text(r.reason, `${p} reason`, 500),
    state: oneOf(r.state, ['open', 'accepted'] as const, `${p} state`),
  }
  if (r.taskId !== undefined) item.taskId = id(r.taskId, `${p} task`)
  if ((item.state === 'accepted') !== (item.taskId !== undefined)) bad(p, 'linked to a task exactly when accepted')
  return item
}

export function checkObject(v: unknown, path = 'Object'): GenesisObject {
  const r = record(v, path)
  onlyKeys(r, ['id', 'projectId', 'kind', 'version', 'createdAt', 'updatedAt', 'data'], path)
  const kind = oneOf(r.kind, ['project', 'conversation', 'plan', 'task'] as const, `${path} kind`)
  const base = {
    id: id(r.id, `${path} id`), projectId: id(r.projectId, `${path} project`), version: int(r.version, `${path} version`, 1),
    createdAt: when(r.createdAt, `${path} created`), updatedAt: when(r.updatedAt, `${path} updated`),
  }
  const d = record(r.data, `${path} data`)
  switch (kind) {
    case 'project':
      onlyKeys(d, ['title'], path)
      return { ...base, kind, data: { title: text(d.title, `${path} title`) } }
    case 'conversation':
      onlyKeys(d, ['title', 'source', 'messages'], path)
      return { ...base, kind, data: { title: text(d.title, `${path} title`), source: checkSource(d.source), messages: checkMessages(d.messages) } }
    case 'plan':
      onlyKeys(d, ['conversationId', 'conversationVersion', 'origin', 'goal', 'items'], path)
      return { ...base, kind, data: {
        conversationId: id(d.conversationId, `${path} conversation`), conversationVersion: int(d.conversationVersion, `${path} conversation version`, 1),
        origin: oneOf(d.origin, ['offline-rules', 'manual-import'] as const, `${path} origin`), goal: text(d.goal, `${path} goal`, 500, 0),
        items: list(d.items, `${path} items`, LIMITS.planItems).map((x, i) => checkPlanItem(x, `${path} item ${i + 1}`)),
      } }
    case 'task':
      onlyKeys(d, ['title', 'status', 'order'], path)
      return { ...base, kind, data: { title: text(d.title, `${path} title`), status: oneOf(d.status, TASK_STATUSES, `${path} status`), order: int(d.order, `${path} order`) } }
  }
}

export function checkEdge(v: unknown, path = 'Link'): Edge {
  const r = record(v, path)
  onlyKeys(r, ['id', 'projectId', 'type', 'from', 'to', 'toVersion', 'locator'], path)
  const e: Edge = {
    id: id(r.id, `${path} id`), projectId: id(r.projectId, `${path} project`),
    type: oneOf(r.type, ['proposed_from', 'derived_from', 'accepted_from'] as const, `${path} type`),
    from: id(r.from, `${path} from`), to: id(r.to, `${path} to`), toVersion: int(r.toVersion, `${path} version`, 1),
  }
  if (r.locator !== undefined) e.locator = id(r.locator, `${path} locator`)
  return e
}

const HASH = /^[0-9a-f]{64}$/
function hash(v: unknown, path: string): string { return typeof v === 'string' && HASH.test(v) ? v : bad(path, 'a SHA-256 value') }

export function checkEvent(v: unknown, path = 'Event'): GenesisEvent {
  const r = record(v, path)
  onlyKeys(r, ['schema', 'id', 'projectId', 'seq', 'type', 'actor', 'at', 'summary', 'changes', 'prevHash', 'hash'], path)
  const schema = int(r.schema, `${path} schema`, 1)
  if (schema > SCHEMA_VERSION) throw new GenesisError('unsupported', 'This history was written by a newer version of Genesis.')
  return {
    schema, id: id(r.id, `${path} id`), projectId: id(r.projectId, `${path} project`), seq: int(r.seq, `${path} number`, 1),
    type: oneOf(r.type, EVENT_TYPES, `${path} type`), actor: text(r.actor, `${path} actor`), at: when(r.at, `${path} time`),
    summary: text(r.summary, `${path} summary`, 1000),
    changes: list(r.changes, `${path} changes`, 10_000).map((c, i) => {
      const p = `${path} change ${i + 1}`
      const cr = record(c, p)
      onlyKeys(cr, ['op', 'object', 'edge'], p)
      return oneOf(cr.op, ['put', 'link'] as const, `${p} kind`) === 'put'
        ? { op: 'put' as const, object: checkObject(cr.object, p) } : { op: 'link' as const, edge: checkEdge(cr.edge, p) }
    }),
    prevHash: hash(r.prevHash, `${path} previous hash`), hash: hash(r.hash, `${path} hash`),
  }
}

export function checkExport(v: unknown): ProjectExport {
  const r = record(v, 'The file')
  if (r.format !== EXPORT_FORMAT) throw new GenesisError('invalid', 'This is not a Genesis project copy.')
  const schemaVersion = int(r.schemaVersion, 'Schema version', 1)
  if (schemaVersion > SCHEMA_VERSION) throw new GenesisError('unsupported', 'This copy was made by a newer version of Genesis. Update Genesis, then try again.')
  const pr = record(r.project, 'Project')
  const dg = record(r.digests, 'Fingerprints')
  return {
    format: EXPORT_FORMAT, schemaVersion, appVersion: text(r.appVersion, 'App version', 40), exportedAt: when(r.exportedAt, 'Export date'),
    project: { id: id(pr.id, 'Project id'), title: text(pr.title, 'Project title') },
    digests: { conversation: hash(dg.conversation, 'Conversation fingerprint'), board: hash(dg.board, 'Board fingerprint'), history: hash(dg.history, 'History fingerprint') },
    events: list(r.events, 'History').map((e, i) => checkEvent(e, `Event ${i + 1}`)),
    objects: list(r.objects, 'Objects').map((o, i) => checkObject(o, `Object ${i + 1}`)),
    edges: list(r.edges, 'Links').map((e, i) => checkEdge(e, `Link ${i + 1}`)),
  }
}

/* ---------- Canonical form and hashing ---------- */

/** JSON with sorted keys, so equal values always hash the same on every device. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`
  if (v !== null && typeof v === 'object') {
    const r = v as Rec
    return `{${Object.keys(r).filter(k => r[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonical(r[k])}`).join(',')}}`
  }
  return JSON.stringify(v)
}
export async function sha256(s: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('')
}
