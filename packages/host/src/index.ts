import {
  GenesisError, LIMITS, checkMessages, checkSource, id as checkId, int, list, oneOf, record as rec, text, TASK_STATUSES,
  type ConversationObject, type ErrorCode, type GenesisEvent, type PlanObject, type ProjectExport, type TaskObject,
} from '@genesis/contracts'
import * as k from '@genesis/kernel'
import { handoffPrompt, parseConversation, planFromRules, readHandoff } from '@genesis/hero'
import { traceAll, type Trace } from '@genesis/atlas'
import { exportProject, inspect, loadState, restore, type Inspection, type RestoreReceipt } from '@genesis/transfer'
import type { Profile, ProfileRegistry, ProfileStore } from '@genesis/storage/types'

/** What the interface needs to put a person back where they were. Holds ids and view choices, never content rights or secrets. */
export interface Capsule {
  app: 'home' | 'collect' | 'hero' | 'board' | 'atlas' | 'copies'
  view: 'list' | 'kanban' | 'history'
  projectId: string | null
  taskId: string | null
  draft: { title: string; text: string }
}
export const EMPTY_CAPSULE: Capsule = { app: 'home', view: 'list', projectId: null, taskId: null, draft: { title: '', text: '' } }

export interface ProjectCard { id: string; title: string; progress: k.Progress; updatedAt: string; sample: boolean }
export interface ProjectView {
  id: string; title: string; progress: k.Progress
  conversations: ConversationObject[]; plans: PlanObject[]; tasks: TaskObject[]
  traces: Trace[]
  history: Pick<GenesisEvent, 'id' | 'seq' | 'type' | 'actor' | 'at' | 'summary'>[]
}

/** Every operation the interface can ask for, with its input and result. */
export interface Calls {
  'profiles.list': [Record<string, never>, Profile[]]
  'profiles.create': [{ name: string }, Profile]
  'projects.list': [Record<string, never>, ProjectCard[]]
  'project.open': [{ projectId: string }, ProjectView]
  'project.rename': [{ projectId: string; title: string }, null]
  'project.delete': [{ projectId: string; confirmTitle: string }, null]
  'conversation.preview': [{ text: string }, { speaker: string; text: string; sentAt?: string }[]]
  'conversation.collect': [{ projectId?: string; title: string; text: string; source: { kind: 'paste' | 'file' | 'sample'; name?: string } }, { projectId: string; conversationId: string }]
  'plan.offline': [{ projectId: string; conversationId: string }, { planId: string }]
  'plan.prompt': [{ projectId: string; conversationId: string }, { prompt: string }]
  'plan.import': [{ projectId: string; conversationId: string; text: string }, { planId: string }]
  'plan.accept': [{ projectId: string; planId: string; version: number; picks: { itemId: string; title: string }[] }, { taskIds: string[] }]
  'task.add': [{ projectId: string; title: string }, { taskId: string }]
  'task.rename': [{ projectId: string; taskId: string; version: number; title: string }, null]
  'task.move': [{ projectId: string; taskId: string; version: number; status: 'todo' | 'doing' | 'done' }, null]
  'copy.export': [{ projectId: string }, ProjectExport]
  'copy.inspect': [{ file: unknown }, Inspection]
  'copy.restore': [{ file: unknown }, RestoreReceipt]
  'capsule.get': [Record<string, never>, Capsule]
  'capsule.save': [Capsule, null]
}
export type CallName = keyof Calls
export type Reply<T> = { ok: true; result: T } | { ok: false; error: { code: ErrorCode; message: string } }

const PERSON: k.Actor = { kind: 'person', id: 'owner' }
const GRANT_MS = 60_000

export interface Host { call(profileId: string, name: string, args: unknown): Promise<Reply<unknown>>; close(): Promise<void> }

export function createHost(registry: ProfileRegistry, version: string, env: k.Env = k.systemEnv): Host {
  async function open(store: ProfileStore, projectId: string): Promise<k.ProjectState> {
    const s = await loadState(store, projectId)
    if (!s) throw new GenesisError('not-found', 'That project is not in this profile.')
    return s
  }
  /** Loads, runs a command, then stores exactly what the command changed. */
  async function change<T>(store: ProfileStore, state: k.ProjectState, actor: k.Actor, fn: (c: k.Ctx) => Promise<T>): Promise<T> {
    const from = state.events.length
    const result = await fn({ state, env, actor })
    const events = state.events.slice(from)
    if (events.length) {
      const objects = new Map(), edges = []
      for (const e of events) for (const c of e.changes) c.op === 'put' ? objects.set(c.object.id, c.object) : edges.push(c.edge)
      await store.append({ projectId: state.id, expectedSeq: from, events, objects: [...objects.values()], edges })
    }
    return result
  }
  const conversation = (s: k.ProjectState, id: string) => {
    const c = k.conversationsOf(s).find(x => x.id === id)
    if (!c) throw new GenesisError('not-found', 'That conversation is not in this project.')
    return c
  }

  type Handler = (store: ProfileStore, a: Record<string, unknown>) => Promise<unknown>
  const pid = (a: Record<string, unknown>) => checkId(a.projectId, 'Project')
  const handlers: Record<Exclude<CallName, 'profiles.list' | 'profiles.create'>, Handler> = {
    async 'projects.list'(store): Promise<ProjectCard[]> {
      const cards: ProjectCard[] = []
      for (const id of await store.projectIds()) {
        const s = await open(store, id)
        cards.push({ id, title: k.projectOf(s).data.title, progress: k.progressOf(s), updatedAt: s.events.at(-1)?.at ?? '', sample: k.conversationsOf(s).some(c => c.data.source.kind === 'sample') })
      }
      return cards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    async 'project.open'(store, a): Promise<ProjectView> {
      const s = await open(store, pid(a))
      const conversations = k.conversationsOf(s), plans = k.plansOf(s), tasks = k.tasksOf(s)
      return {
        id: s.id, title: k.projectOf(s).data.title, progress: k.progressOf(s), conversations, plans, tasks,
        traces: traceAll(tasks, s.edges.values(), plans, conversations),
        history: s.events.map(({ id, seq, type, actor, at, summary }) => ({ id, seq, type, actor, at, summary })),
      }
    },
    async 'project.rename'(store, a) { await change(store, await open(store, pid(a)), PERSON, c => k.renameProject(c, a.title as string)); return null },
    async 'project.delete'(store, a) {
      const s = await open(store, pid(a))
      if (a.confirmTitle !== k.projectOf(s).data.title) throw new GenesisError('invalid', 'The project name does not match, so nothing was deleted.')
      await store.remove(s.id)
      return null
    },
    async 'conversation.preview'(_s, a) { return parseConversation(text(a.text, 'The conversation', LIMITS.conversationText, 0)) },
    async 'conversation.collect'(store, a) {
      const parsed = parseConversation(text(a.text, 'The conversation', LIMITS.conversationText))
      if (!parsed.length) throw new GenesisError('invalid', 'There are no messages in that text.')
      checkMessages(parsed.map((m, i) => ({ ...m, id: `msg_${i}` })))
      const source = checkSource(a.source)
      const title = k.cleanTitle(a.title, 'The project name')
      const existing = a.projectId === undefined ? null : await open(store, pid(a))
      const state = existing ?? k.emptyState(env.id('proj'))
      return change(store, state, PERSON, async c => {
        if (!existing) await k.createProject(c, title)
        return { projectId: state.id, conversationId: await k.collectConversation(c, { title, source, messages: parsed }) }
      })
    },
    async 'plan.offline'(store, a) {
      const s = await open(store, pid(a))
      const conv = conversation(s, checkId(a.conversationId, 'Conversation'))
      const draft = planFromRules(conv.data.messages)
      if (!draft.items.length) throw new GenesisError('invalid', 'The offline rules found no sentence that states a task. You can bring a plan from an assistant, or add tasks on the board.')
      const actor: k.Actor = { kind: 'agent', id: 'hero-offline-rules', grant: { projectId: s.id, conversationId: conv.id, expiresAt: new Date(Date.parse(env.now()) + GRANT_MS).toISOString() } }
      return { planId: await change(store, s, actor, c => k.proposePlan(c, conv.id, 'offline-rules', draft)) }
    },
    async 'plan.prompt'(store, a) {
      return { prompt: handoffPrompt(conversation(await open(store, pid(a)), checkId(a.conversationId, 'Conversation')).data.messages) }
    },
    async 'plan.import'(store, a) {
      const s = await open(store, pid(a))
      const conv = conversation(s, checkId(a.conversationId, 'Conversation'))
      const draft = readHandoff(text(a.text, 'The plan', 500_000), conv.data.messages)
      return { planId: await change(store, s, PERSON, c => k.proposePlan(c, conv.id, 'manual-import', draft)) }
    },
    async 'plan.accept'(store, a) {
      const picks = list(a.picks, 'Chosen tasks', LIMITS.planItems).map(p => { const r = rec(p, 'Chosen task'); return { itemId: checkId(r.itemId, 'Chosen task'), title: r.title as string } })
      return { taskIds: await change(store, await open(store, pid(a)), PERSON, c => k.acceptPlan(c, checkId(a.planId, 'Plan'), int(a.version, 'Version', 1), picks)) }
    },
    async 'task.add'(store, a) { return { taskId: await change(store, await open(store, pid(a)), PERSON, c => k.addTask(c, a.title as string)) } },
    async 'task.rename'(store, a) { await change(store, await open(store, pid(a)), PERSON, c => k.renameTask(c, checkId(a.taskId, 'Task'), int(a.version, 'Version', 1), a.title as string)); return null },
    async 'task.move'(store, a) { await change(store, await open(store, pid(a)), PERSON, c => k.moveTask(c, checkId(a.taskId, 'Task'), int(a.version, 'Version', 1), oneOf(a.status, TASK_STATUSES, 'Status'))); return null },
    async 'copy.export'(store, a) { return exportProject(await open(store, pid(a)), version, env.now()) },
    async 'copy.inspect'(store, a) { return inspect(store, a.file) },
    async 'copy.restore'(store, a) { return restore(store, a.file) },
    async 'capsule.get'(store): Promise<Capsule> {
      const saved = await store.getMeta('capsule')
      if (saved === undefined) return EMPTY_CAPSULE
      let c: Capsule
      try { c = readCapsule(rec(saved, 'Capsule')) } catch { return EMPTY_CAPSULE }
      // Check again what the ids point at: the project or task may be gone since the capsule was saved.
      const s = c.projectId ? await loadState(store, c.projectId) : null
      if (!s) return { ...c, projectId: null, taskId: null, app: c.projectId && c.app !== 'copies' ? 'home' : c.app }
      return c.taskId && s.objects.get(c.taskId)?.kind !== 'task' ? { ...c, taskId: null } : c
    },
    async 'capsule.save'(store, a) { await store.setMeta('capsule', readCapsule(a)); return null },
  }

  async function run(profileId: string, name: string, args: unknown): Promise<unknown> {
    const a = rec(args ?? {}, 'Request')
    if (name === 'profiles.list') {
      if (!(await registry.list()).length) await registry.create({ id: env.id('prof'), name: 'Main', createdAt: env.now() })
      return registry.list()
    }
    if (name === 'profiles.create') {
      const p: Profile = { id: env.id('prof'), name: text(typeof a.name === 'string' ? a.name.trim() : a.name, 'The profile name', 60), createdAt: env.now() }
      if ((await registry.list()).some(x => x.name.toLowerCase() === p.name.toLowerCase())) throw new GenesisError('conflict', 'A profile with that name already exists.')
      await registry.create(p)
      return p
    }
    if (!Object.hasOwn(handlers, name)) throw new GenesisError('not-found', 'Genesis does not know that request.')
    return handlers[name as keyof typeof handlers](await registry.open(checkId(profileId, 'Profile')), a)
  }

  let queue: Promise<unknown> = Promise.resolve()
  return {
    call(profileId, name, args) {
      // One at a time: two quick clicks never race. Other windows are caught by expectedSeq.
      const next = queue.then(async (): Promise<Reply<unknown>> => {
        try { return { ok: true, result: await run(profileId, name, args) } } catch (e) {
          if (e instanceof GenesisError) return { ok: false, error: { code: e.code, message: e.message } }
          console.error(e)
          return { ok: false, error: { code: 'internal', message: 'Genesis could not finish that. Nothing was changed.' } }
        }
      })
      queue = next
      return next
    },
    async close() { await queue; await registry.close() },
  }
}

function readCapsule(r: Record<string, unknown>): Capsule {
  const d = rec(r.draft, 'Draft')
  return {
    app: oneOf(r.app, ['home', 'collect', 'hero', 'board', 'atlas', 'copies'] as const, 'App'),
    view: oneOf(r.view, ['list', 'kanban', 'history'] as const, 'View'),
    projectId: r.projectId === null ? null : checkId(r.projectId, 'Project'),
    taskId: r.taskId === null ? null : checkId(r.taskId, 'Task'),
    draft: { title: text(d.title, 'Draft name', 1000, 0), text: text(d.text, 'Draft', LIMITS.conversationText, 0) },
  }
}
