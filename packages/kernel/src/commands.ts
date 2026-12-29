import {
  GenesisError, LIMITS, TASK_STATUSES, checkMessages, checkSource, id as checkId, isSource, oneOf, passagesOf, text,
  type Change, type ConversationSource, type GenesisObject, type Message, type PlanItem, type PlanOrigin, type SourceObject, type TaskObject, type TaskStatus,
} from '@genesis/contracts'
import { allTasksOf, projectOf, record, rulesOf, runsOf, tasksOf, type Env, type ProjectState } from './state.ts'

/**
 * Who is asking. An agent carries a grant for one conversation in one project until a set time.
 * It can propose there and nothing else.
 */
export type Actor =
  | { kind: 'person'; id: string }
  | { kind: 'agent'; id: string; grant: { projectId: string; conversationId: string; expiresAt: string } }

export interface Ctx {
  state: ProjectState; env: Env; actor: Actor
  /** Automations switched on in this workspace. The choice is not part of the project, so a restored copy never starts any. */
  activeRules?: ReadonlySet<string>
}
export const label = (a: Actor) => `${a.kind}:${a.id}`
export const denied = (m: string): never => { throw new GenesisError('denied', m) }

export function person(c: Ctx): void {
  if (c.actor.kind !== 'person') denied('Only a person can do this. An agent can propose a plan and nothing more.')
}
export function get<K extends GenesisObject['kind']>(c: Ctx, id: string, kind: K): Extract<GenesisObject, { kind: K }> {
  const o = c.state.objects.get(id)
  if (!o || o.kind !== kind) throw new GenesisError('not-found', `That ${kind} is not in this project.`)
  return o as Extract<GenesisObject, { kind: K }>
}
export function next<T extends GenesisObject>(c: Ctx, o: T, data: Partial<T['data']>): T {
  return { ...o, version: o.version + 1, updatedAt: c.env.now(), data: { ...o.data, ...data } }
}
export function fresh<K extends GenesisObject['kind']>(c: Ctx, id: string, kind: K, data: Extract<GenesisObject, { kind: K }>['data']): Extract<GenesisObject, { kind: K }> {
  const now = c.env.now()
  return { id, projectId: c.state.id, kind, version: 1, createdAt: now, updatedAt: now, data } as Extract<GenesisObject, { kind: K }>
}
export function sameVersion(o: GenesisObject, expected: number): void {
  if (o.version !== expected) throw new GenesisError('conflict', 'This changed somewhere else first. The latest version is now showing.')
}
export const put = (object: GenesisObject): Change => ({ op: 'put', object })
export const cleanTitle = (v: unknown, what = 'The title') => text(typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v, what)

export async function createProject(c: Ctx, title: string): Promise<void> {
  person(c)
  const t = cleanTitle(title, 'The project name')
  if (c.state.events.length) throw new GenesisError('conflict', 'This project already exists.')
  await record(c.state, c.env, label(c.actor), 'project.created', `Created the project “${t}”`, [put(fresh(c, c.state.id, 'project', { title: t }))])
}

export async function renameProject(c: Ctx, title: string): Promise<void> {
  person(c)
  const t = cleanTitle(title, 'The project name')
  const p = projectOf(c.state)
  if (p.data.title === t) return
  await record(c.state, c.env, label(c.actor), 'project.renamed', `Renamed the project to “${t}”`, [put(next(c, p, { title: t }))])
}

export async function collectConversation(c: Ctx, a: { title: string; source: ConversationSource; messages: Omit<Message, 'id'>[] }): Promise<string> {
  person(c)
  const messages = checkMessages(a.messages.map(m => ({ ...m, id: c.env.id('msg') })))
  const conv = fresh(c, c.env.id('conv'), 'conversation', { title: cleanTitle(a.title, 'The conversation name'), source: checkSource(a.source), messages })
  await record(c.state, c.env, label(c.actor), 'conversation.collected', `Collected a conversation of ${messages.length} ${messages.length === 1 ? 'message' : 'messages'}`, [put(conv)])
  return conv.id
}

export function getSource(c: Ctx, id: string): SourceObject {
  const o = c.state.objects.get(id)
  if (!isSource(o)) throw new GenesisError('not-found', 'That conversation or note is not in this project.')
  return o
}
export const nextOrder = (c: Ctx) => Math.max(0, ...allTasksOf(c.state).map(t => t.data.order)) + 1

export interface PlanDraft { goal: string; items: { title: string; messageId: string | null; quote: string; reason: string }[] }

/** Holds an agent to its grant: this project, this source, until its time is up. */
export function granted(c: Ctx, sourceId: string): void {
  if (c.actor.kind !== 'agent') return
  const g = c.actor.grant
  if (g.projectId !== c.state.id || g.conversationId !== sourceId) denied('This agent was not given that conversation.')
  if (Date.parse(g.expiresAt) <= Date.parse(c.env.now())) denied('This agent’s time on the task has run out.')
}

export async function proposePlan(c: Ctx, conversationId: string, origin: PlanOrigin, draft: PlanDraft, author?: string): Promise<string> {
  granted(c, conversationId)
  const conv = getSource(c, conversationId)
  if (!draft.items.length) throw new GenesisError('invalid', 'The plan has no tasks in it.')
  if (draft.items.length > LIMITS.planItems) throw new GenesisError('invalid', `A plan can hold at most ${LIMITS.planItems} tasks.`)
  const items = draft.items.map((i): PlanItem => {
    if (i.messageId !== null && !passagesOf(conv).some(m => m.id === i.messageId)) throw new GenesisError('invalid', 'A proposed task names a message that is not in the conversation.')
    return { id: c.env.id('item'), title: cleanTitle(i.title, 'A task title'), messageId: i.messageId, quote: i.quote, reason: text(i.reason, 'A reason', 500), state: 'open' }
  })
  const plan = fresh(c, c.env.id('plan'), 'plan', { ...(author && { author: text(author, 'The planner’s name', 60) }), conversationId, conversationVersion: conv.version, origin, goal: text(draft.goal, 'The goal', 500, 0), items })
  await record(c.state, c.env, label(c.actor), 'plan.proposed', `Proposed a plan with ${items.length} ${items.length === 1 ? 'task' : 'tasks'}`, [
    put(plan),
    { op: 'link', edge: { id: c.env.id('edge'), projectId: c.state.id, type: 'proposed_from', from: plan.id, to: conv.id, toVersion: conv.version } },
  ])
  return plan.id
}

/** Accepting is one event: the plan, its tasks and their source links change together or not at all. */
export async function acceptPlan(c: Ctx, planId: string, expectedVersion: number, picks: { itemId: string; title: string }[]): Promise<string[]> {
  person(c)
  const plan = get(c, planId, 'plan')
  sameVersion(plan, expectedVersion)
  if (!picks.length) throw new GenesisError('invalid', 'Choose at least one task to accept.')
  const conv = getSource(c, plan.data.conversationId)
  const items = plan.data.items.map(i => ({ ...i }))
  let order = nextOrder(c) - 1
  const tasks: TaskObject[] = [], links: Change[] = []
  for (const p of picks) {
    const item = items.find(i => i.id === p.itemId)
    if (!item) throw new GenesisError('not-found', 'A chosen task is not in this plan.')
    if (item.state !== 'open') throw new GenesisError('conflict', `“${item.title}” was already ${item.state}.`)
    const task = fresh(c, c.env.id('task'), 'task', { title: cleanTitle(p.title, 'A task title'), status: 'todo', order: ++order })
    item.state = 'accepted'
    item.taskId = task.id
    tasks.push(task)
    const edge = (type: 'accepted_from' | 'derived_from', to: string, toVersion: number, locator: string): Change =>
      ({ op: 'link', edge: { id: c.env.id('edge'), projectId: c.state.id, type, from: task.id, to, toVersion, locator } })
    links.push(edge('accepted_from', plan.id, plan.version, item.id))
    if (item.messageId) links.push(edge('derived_from', conv.id, plan.data.conversationVersion, item.messageId))
  }
  await record(c.state, c.env, label(c.actor), 'plan.accepted', `Accepted ${tasks.length} of ${items.length} proposed tasks`, [...tasks.map(put), put(next(c, plan, { items })), ...links])
  return tasks.map(t => t.id)
}

export async function addTask(c: Ctx, title: string, madeBy?: string): Promise<string> {
  person(c)
  projectOf(c.state)
  const t = cleanTitle(title, 'The task title')
  const task = fresh(c, c.env.id('task'), 'task', { title: t, status: 'todo', order: nextOrder(c), ...(madeBy && { madeBy }) })
  await record(c.state, c.env, label(c.actor), 'task.added', madeBy ? `Added “${t}” with ${madeBy}` : `Added “${t}” by hand`, [put(task)])
  return task.id
}

export async function renameTask(c: Ctx, taskId: string, expectedVersion: number, title: string): Promise<void> {
  person(c)
  const task = get(c, taskId, 'task')
  sameVersion(task, expectedVersion)
  const t = cleanTitle(title, 'The task title')
  if (t === task.data.title) return
  await record(c.state, c.env, label(c.actor), 'task.renamed', `Renamed “${task.data.title}” to “${t}”`, [put(next(c, task, { title: t }))])
}

const VERB: Record<TaskStatus, string> = { todo: 'Moved back to To do', doing: 'Started', done: 'Completed' }
export async function moveTask(c: Ctx, taskId: string, expectedVersion: number, status: TaskStatus): Promise<number> {
  person(c)
  const task = get(c, checkId(taskId, 'Task'), 'task')
  sameVersion(task, expectedVersion)
  oneOf(status, TASK_STATUSES, 'Status')
  if (task.data.removed) throw new GenesisError('conflict', 'That task was removed. Bring it back first.')
  if (task.data.status === status) return 0
  await record(c.state, c.env, label(c.actor), 'task.moved', `${VERB[status]}: “${task.data.title}”`, [put(next(c, task, { status }))])
  return status === 'done' ? runRules(c, task) : 0
}

/**
 * Runs the automations that wait for this completion. The result is stored as an event, so replaying
 * the history shows what happened and never runs anything again. What a rule adds is not done, so rules cannot chain.
 */
async function runRules(c: Ctx, task: TaskObject): Promise<number> {
  let ran = 0
  for (const r of rulesOf(c.state)) {
    if (!c.activeRules?.has(r.id) || (r.data.taskId !== null && r.data.taskId !== task.id)) continue
    const before = runsOf(c.state).filter(x => x.data.ruleId === r.id)
    // Reopening and finishing the same task again is not a new reason to run.
    if (before.length >= r.data.limit || before.some(x => x.data.causeTaskId === task.id)) continue
    const title = cleanTitle(r.data.addTitle.replaceAll('{task}', task.data.title).slice(0, LIMITS.title))
    const made = fresh(c, c.env.id('task'), 'task', { title, status: 'todo', order: nextOrder(c), madeBy: 'Pulse' })
    const run = fresh(c, c.env.id('run'), 'run', { ruleId: r.id, causeTaskId: task.id, taskId: made.id, state: 'done' })
    await record(c.state, c.env, `rule:${r.id}`, 'pulse.ran', `Pulse added “${title}”`, [put(made), put(run)])
    ran++
  }
  return ran
}

export interface Progress { done: number; total: number; stage: 'collected' | 'planned' | 'underway' | 'complete' }
export function progressOf(s: ProjectState): Progress {
  const tasks = tasksOf(s)
  const done = tasks.filter(t => t.data.status === 'done').length
  const planned = [...s.objects.values()].some(o => o.kind === 'plan')
  const stage = tasks.length === 0 ? (planned ? 'planned' : 'collected') : done === tasks.length ? 'complete' : 'underway'
  return { done, total: tasks.length, stage }
}
