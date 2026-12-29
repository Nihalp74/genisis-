/** Shared contracts. Every other package depends on this one; it depends on nothing. */

/** 2 adds notes, reviews, rules, runs and removed tasks. 3 adds what made a task. Older files still open. */
export const SCHEMA_VERSION = 3
export const EXPORT_FORMAT = 'genesis.project'

export const LIMITS = {
  title: 200,
  messages: 5000,
  messageText: 20_000,
  conversationText: 2_000_000,
  planItems: 100,
  passages: 2000,
  findings: 300,
  ruleRuns: 20,
} as const

export type TaskStatus = 'todo' | 'doing' | 'done'
export const TASK_STATUSES: readonly TaskStatus[] = ['todo', 'doing', 'done']

export interface Message { id: string; speaker: string; text: string; sentAt?: string }
export interface ConversationSource { kind: 'paste' | 'file' | 'sample'; name?: string }

export interface ProjectData { title: string }
export interface ConversationData { title: string; source: ConversationSource; messages: Message[] }
/** A line or paragraph of a note. It keeps its id while its words stay the same. */
export interface NotePassage { id: string; text: string }
export interface NoteData { title: string; source: { kind: 'typed' | 'file'; name?: string }; passages: NotePassage[] }

export interface PlanItem {
  id: string
  title: string
  /** Message this item came from, or null when the plan's author named none. */
  messageId: string | null
  quote: string
  /** Why it was proposed, in words a person can check. */
  reason: string
  state: 'open' | 'accepted' | 'declined'
  taskId?: string
}
/** offline-rules is a fixed set of text rules. It is never a model. */
export type PlanOrigin = 'offline-rules' | 'manual-import'
/** conversationId names the source, which is a conversation or a note. The name is kept so version 1 plans still read. */
export interface PlanData { /** Who made a plan that was brought in by hand, in the person's words. */ author?: string; conversationId: string; conversationVersion: number; origin: PlanOrigin; goal: string; items: PlanItem[] }
export interface TaskData { title: string; status: TaskStatus; order: number; removed?: true; /** The app or automation that added it. Absent when a person did, or a plan. */ madeBy?: string }

export type Verdict = 'agree' | 'change' | 'drop' | 'add'
export const VERDICTS: readonly Verdict[] = ['agree', 'change', 'drop', 'add']
export interface Finding {
  id: string
  /** The plan item it is about. Null only for "add". */
  itemId: string | null
  verdict: Verdict
  /** The proposed title, for "change" and "add". */
  title?: string
  passageId?: string
  reason: string
  state: 'open' | 'approved' | 'dismissed'
}
/** offline-checks compares a plan with its source by fixed rules. It is never a model. */
export type ReviewOrigin = 'offline-checks' | 'manual-import' | 'person'
export interface ReviewData { planId: string; planVersion: number; origin: ReviewOrigin; author: string; findings: Finding[] }

/** One local automation: when a task is done, add another. taskId null means any task. */
export interface RuleData { taskId: string | null; addTitle: string; limit: number; removed?: true }
export interface RunData { ruleId: string; causeTaskId: string; taskId: string; state: 'done' | 'undone' }

interface Base<K extends string, D> {
  id: string; projectId: string; kind: K; version: number
  createdAt: string; updatedAt: string; data: D
}
export type ProjectObject = Base<'project', ProjectData>
export type ConversationObject = Base<'conversation', ConversationData>
export type PlanObject = Base<'plan', PlanData>
export type TaskObject = Base<'task', TaskData>
export type NoteObject = Base<'note', NoteData>
export type ReviewObject = Base<'review', ReviewData>
export type RuleObject = Base<'rule', RuleData>
export type RunObject = Base<'run', RunData>
export type GenesisObject = ProjectObject | ConversationObject | PlanObject | TaskObject | NoteObject | ReviewObject | RuleObject | RunObject
export type Kind = GenesisObject['kind']
const KINDS: readonly Kind[] = ['project', 'conversation', 'plan', 'task', 'note', 'review', 'rule', 'run']

/** Anything tasks can come from, read the same way. */
export type SourceObject = ConversationObject | NoteObject
export interface Passage { id: string; text: string; speaker?: string; sentAt?: string }
export const isSource = (o: GenesisObject | undefined): o is SourceObject => o?.kind === 'conversation' || o?.kind === 'note'
export const passagesOf = (o: SourceObject): Passage[] => (o.kind === 'conversation' ? o.data.messages : o.data.passages)

/** derived_from says a task came from a passage; linked_to that a person related it to one; accepted_from names the plan item. */
export type EdgeType = 'proposed_from' | 'derived_from' | 'accepted_from' | 'linked_to' | 'reviews'
const EDGE_TYPES: readonly EdgeType[] = ['proposed_from', 'derived_from', 'accepted_from', 'linked_to', 'reviews']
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
  | 'plan.accepted' | 'task.added' | 'task.renamed' | 'task.moved' | 'task.removed' | 'task.returned' | 'task.linked'
  | 'note.added' | 'note.edited' | 'review.recorded' | 'review.settled'
  | 'rule.added' | 'rule.removed' | 'pulse.ran' | 'pulse.undone'
export const EVENT_TYPES: readonly EventType[] = [
  'project.created', 'project.renamed', 'conversation.collected', 'plan.proposed',
  'plan.accepted', 'task.added', 'task.renamed', 'task.moved', 'task.removed', 'task.returned', 'task.linked',
  'note.added', 'note.edited', 'review.recorded', 'review.settled', 'rule.added', 'rule.removed', 'pulse.ran', 'pulse.undone',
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
    state: oneOf(r.state, ['open', 'accepted', 'declined'] as const, `${p} state`),
  }
  if (r.taskId !== undefined) item.taskId = id(r.taskId, `${p} task`)
  if ((item.state === 'accepted') !== (item.taskId !== undefined)) bad(p, 'linked to a task exactly when accepted')
  return item
}

function onlyTrue(v: unknown, path: string): true { return v === true ? true : bad(path, 'true or absent') }
export function checkPassages(v: unknown, path = 'Note'): NotePassage[] {
  const seen = new Set<string>()
  let total = 0
  const out = list(v, path, LIMITS.passages).map((x, i) => {
    const p = `${path} passage ${i + 1}`, r = record(x, p)
    onlyKeys(r, ['id', 'text'], p)
    const q = { id: id(r.id, `${p} id`), text: text(r.text, p, LIMITS.messageText) }
    if (seen.has(q.id)) bad(`${p} id`, 'unique')
    seen.add(q.id)
    total += q.text.length
    return q
  })
  if (!out.length) bad(path, 'filled in')
  if (total > LIMITS.conversationText) bad(path, `at most ${LIMITS.conversationText} characters`)
  return out
}
function checkFinding(v: unknown, p: string): Finding {
  const r = record(v, p)
  onlyKeys(r, ['id', 'itemId', 'verdict', 'title', 'passageId', 'reason', 'state'], p)
  const f: Finding = {
    id: id(r.id, `${p} id`), itemId: r.itemId === null ? null : id(r.itemId, `${p} item`), verdict: oneOf(r.verdict, VERDICTS, `${p} verdict`),
    reason: text(r.reason, `${p} reason`, 500), state: oneOf(r.state, ['open', 'approved', 'dismissed'] as const, `${p} state`),
  }
  if (r.title !== undefined) f.title = text(r.title, `${p} title`)
  if (r.passageId !== undefined) f.passageId = id(r.passageId, `${p} passage`)
  if ((f.verdict === 'add') !== (f.itemId === null)) bad(p, 'about a plan item unless it adds one')
  if ((f.verdict === 'add' || f.verdict === 'change') !== (f.title !== undefined)) bad(p, 'given a title exactly when it adds or changes a task')
  return f
}

export function checkObject(v: unknown, path = 'Object'): GenesisObject {
  const r = record(v, path)
  onlyKeys(r, ['id', 'projectId', 'kind', 'version', 'createdAt', 'updatedAt', 'data'], path)
  const kind = oneOf(r.kind, KINDS, `${path} kind`)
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
      onlyKeys(d, ['author', 'conversationId', 'conversationVersion', 'origin', 'goal', 'items'], path)
      return { ...base, kind, data: {
        ...(d.author !== undefined && { author: text(d.author, `${path} author`, 60) }),
        conversationId: id(d.conversationId, `${path} conversation`), conversationVersion: int(d.conversationVersion, `${path} conversation version`, 1),
        origin: oneOf(d.origin, ['offline-rules', 'manual-import'] as const, `${path} origin`), goal: text(d.goal, `${path} goal`, 500, 0),
        items: list(d.items, `${path} items`, LIMITS.planItems).map((x, i) => checkPlanItem(x, `${path} item ${i + 1}`)),
      } }
    case 'task':
      onlyKeys(d, ['title', 'status', 'order', 'removed', 'madeBy'], path)
      return { ...base, kind, data: { title: text(d.title, `${path} title`), status: oneOf(d.status, TASK_STATUSES, `${path} status`), order: int(d.order, `${path} order`), ...(d.removed !== undefined && { removed: onlyTrue(d.removed, `${path} removed`) }), ...(d.madeBy !== undefined && { madeBy: text(d.madeBy, `${path} maker`, 80) }) } }
    case 'note': {
      onlyKeys(d, ['title', 'source', 'passages'], path)
      const s = record(d.source, `${path} source`)
      onlyKeys(s, ['kind', 'name'], `${path} source`)
      return { ...base, kind, data: {
        title: text(d.title, `${path} title`), passages: checkPassages(d.passages),
        source: { kind: oneOf(s.kind, ['typed', 'file'] as const, `${path} source`), ...(s.name !== undefined && { name: text(s.name, `${path} file name`) }) },
      } }
    }
    case 'review':
      onlyKeys(d, ['planId', 'planVersion', 'origin', 'author', 'findings'], path)
      return { ...base, kind, data: {
        planId: id(d.planId, `${path} plan`), planVersion: int(d.planVersion, `${path} plan version`, 1),
        origin: oneOf(d.origin, ['offline-checks', 'manual-import', 'person'] as const, `${path} origin`), author: text(d.author, `${path} author`, 60),
        findings: list(d.findings, `${path} findings`, LIMITS.findings).map((x, i) => checkFinding(x, `${path} finding ${i + 1}`)),
      } }
    case 'rule':
      onlyKeys(d, ['taskId', 'addTitle', 'limit', 'removed'], path)
      return { ...base, kind, data: {
        taskId: d.taskId === null ? null : id(d.taskId, `${path} task`), addTitle: text(d.addTitle, `${path} title`), limit: ruleLimit(d.limit),
        ...(d.removed !== undefined && { removed: onlyTrue(d.removed, `${path} removed`) }),
      } }
    case 'run':
      onlyKeys(d, ['ruleId', 'causeTaskId', 'taskId', 'state'], path)
      return { ...base, kind, data: { ruleId: id(d.ruleId, `${path} rule`), causeTaskId: id(d.causeTaskId, `${path} cause`), taskId: id(d.taskId, `${path} task`), state: oneOf(d.state, ['done', 'undone'] as const, `${path} state`) } }
  }
}

export function ruleLimit(v: unknown): number {
  const n = int(v, 'The number of runs', 1)
  return n <= LIMITS.ruleRuns ? n : bad('The number of runs', `at most ${LIMITS.ruleRuns}`)
}

export function checkEdge(v: unknown, path = 'Link'): Edge {
  const r = record(v, path)
  onlyKeys(r, ['id', 'projectId', 'type', 'from', 'to', 'toVersion', 'locator'], path)
  const e: Edge = {
    id: id(r.id, `${path} id`), projectId: id(r.projectId, `${path} project`),
    type: oneOf(r.type, EDGE_TYPES, `${path} type`),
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
