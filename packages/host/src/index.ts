import {
  GenesisError, LIMITS, checkMessages, checkSource, id as checkId, int, list, oneOf, record as rec, text, TASK_STATUSES,
  type ConversationObject, type ErrorCode, type GenesisEvent, type PlanObject, type ProjectExport, type TaskObject,
} from '@genesis/contracts'
import { ROLES, localAccess, require as need, type Access, type Grant, type Invitation, type LogEntry, type Member, type Permission, type Principal } from '@genesis/identity'
import * as k from '@genesis/kernel'
import { handoffPrompt, parseConversation, planFromRules, readHandoff } from '@genesis/hero'
import { traceAll, type Trace } from '@genesis/atlas'
import { exportProject, inspect, loadState, restore, type Inspection, type RestoreReceipt } from '@genesis/transfer'
import type { Profile, ProfileRegistry, ProfileStore } from '@genesis/storage/types'

/** What the host needs from a backup keeper. Only the server edition has one. */
export interface Backups {
  list(workspaceId: string): Promise<BackupInfo[]>
  make(workspaceId: string): Promise<BackupInfo>
  restoreInto(workspaceId: string, backupId: string, newWorkspaceId: string): Promise<void>
  forget(workspaceId: string, projectId: string): Promise<void>
  forgetAll(workspaceId: string): Promise<void>
}
export interface BackupInfo { id: string; madeAt: string; bytes: number }
export interface Workspace extends Profile, Grant {}

/** What the interface needs to put a person back where they were. Holds ids and view choices, never content rights or secrets. */
export interface Capsule {
  app: 'home' | 'collect' | 'hero' | 'board' | 'atlas' | 'copies' | 'workspace'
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
  history: (Pick<GenesisEvent, 'id' | 'seq' | 'type' | 'at' | 'summary'> & { by: string })[]
}

/** Every operation the interface can ask for, with its input and result. */
export interface Calls {
  'workspaces.list': [Record<string, never>, Workspace[]]
  'workspaces.create': [{ name: string }, Workspace]
  'workspace.rename': [{ name: string }, null]
  'workspace.delete': [{ confirmName: string }, null]
  'workspace.log': [Record<string, never>, LogEntry[]]
  'workspace.leave': [Record<string, never>, null]
  'members.list': [Record<string, never>, Member[]]
  'members.set': [{ accountId: string } & Grant, null]
  'members.remove': [{ accountId: string }, null]
  'members.invite': [Grant, Invitation]
  'backups.list': [Record<string, never>, BackupInfo[]]
  'backups.make': [Record<string, never>, BackupInfo]
  'backups.restore': [{ backupId: string; name: string }, Workspace]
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

/** Every operation inside a workspace and the right it needs. A new operation does not compile until it is listed. */
type Scoped = Exclude<CallName, 'workspaces.list' | 'workspaces.create'>
export const NEEDS: Record<Scoped, Permission> = {
  'workspace.rename': 'manage', 'workspace.log': 'manage', 'workspace.delete': 'manage', 'workspace.leave': 'read',
  'members.list': 'read', 'members.set': 'manage', 'members.remove': 'manage', 'members.invite': 'manage',
  'backups.list': 'manage', 'backups.make': 'manage', 'backups.restore': 'manage',
  'projects.list': 'read', 'project.open': 'read', 'project.rename': 'write', 'project.delete': 'manage',
  'conversation.preview': 'read', 'conversation.collect': 'write',
  'plan.offline': 'write', 'plan.prompt': 'export', 'plan.import': 'write', 'plan.accept': 'write',
  'task.add': 'write', 'task.rename': 'write', 'task.move': 'write',
  'copy.export': 'export', 'copy.inspect': 'write', 'copy.restore': 'write',
  'capsule.get': 'read', 'capsule.save': 'read',
}
const GRANT_MS = 60_000

export interface Host { call(who: Principal, workspaceId: string, name: string, args: unknown): Promise<Reply<unknown>>; close(): Promise<void> }

export interface HostOptions { env?: k.Env; access?: Access; backups?: Backups }

export function createHost(registry: ProfileRegistry, version: string, options: HostOptions = {}): Host {
  const env = options.env ?? k.systemEnv
  const access = options.access ?? localAccess(async () => (await registry.list()).map(w => w.id))
  const backups = (): Backups => { if (!options.backups) throw new GenesisError('unsupported', 'This edition has no automatic backups. Save a copy instead.'); return options.backups }
  async function open(store: ProfileStore, projectId: string): Promise<k.ProjectState> {
    const s = await loadState(store, projectId)
    if (!s) throw new GenesisError('not-found', 'That project is not in this workspace.')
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

  const AGENTS: Record<string, string> = { 'agent:hero-offline-rules': 'HERO offline rules' }
  async function byline(actor: string, who: Principal): Promise<string> {
    if (actor === `person:${who.id}`) return 'You'
    return AGENTS[actor] ?? (actor.startsWith('person:') ? await access.nameOf(actor.slice(7)) : null) ?? 'Someone on another device'
  }
  const wsName = (v: unknown) => text(typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v, 'The workspace name', 60)
  const readGrant = (a: Record<string, unknown>): Grant => ({ role: oneOf(a.role, ROLES, 'Role'), canExport: a.canExport === true })
  async function newWorkspace(who: Principal, name: unknown, fill?: (id: string) => Promise<void>): Promise<Workspace> {
    const mine = await listFor(who), w: Profile = { id: env.id('prof'), name: wsName(name), createdAt: env.now() }
    if (mine.some(x => x.name.toLowerCase() === w.name.toLowerCase())) throw new GenesisError('conflict', 'You already have a workspace with that name.')
    await fill?.(w.id)
    await registry.create(w)
    await access.own(who.id, w.id)
    return { ...w, role: 'owner', canExport: true }
  }
  async function listFor(who: Principal): Promise<Workspace[]> {
    const ids = new Set(await access.workspacesOf(who.id)), out: Workspace[] = []
    for (const w of await registry.list()) { const g = ids.has(w.id) && await access.grant(who.id, w.id); if (g) out.push({ ...w, ...g }) }
    return out
  }

  interface In { store: ProfileStore; who: Principal; workspaceId: string; me: k.Actor; grant: Grant }
  type Handler = (x: In, a: Record<string, unknown>) => Promise<unknown>
  const pid = (a: Record<string, unknown>) => checkId(a.projectId, 'Project')
  const handlers: Record<Scoped, Handler> = {
    async 'workspace.rename'(x, a) { const n = wsName(a.name); await registry.rename(x.workspaceId, n); await access.log(x.workspaceId, x.who.name, `Renamed the workspace to ${n}`); return null },
    async 'workspace.delete'(x, a) {
      const w = (await registry.list()).find(p => p.id === x.workspaceId)
      if (!w || a.confirmName !== w.name) throw new GenesisError('invalid', 'The workspace name does not match, so nothing was deleted.')
      await options.backups?.forgetAll(w.id)
      await registry.remove(w.id)
      return null
    },
    'workspace.log': x => access.readLog(x.workspaceId),
    async 'workspace.leave'(x) { await access.removeMember(x.who.name, x.workspaceId, x.who.id); return null },
    'members.list': x => access.members(x.workspaceId),
    async 'members.set'(x, a) { await access.setGrant(x.who.name, x.workspaceId, checkId(a.accountId, 'Person'), readGrant(a)); return null },
    async 'members.remove'(x, a) { await access.removeMember(x.who.name, x.workspaceId, checkId(a.accountId, 'Person')); return null },
    'members.invite': (x, a) => access.invite(x.who.name, x.workspaceId, readGrant(a)),
    'backups.list': x => backups().list(x.workspaceId),
    async 'backups.make'(x) { const b = await backups().make(x.workspaceId); await access.log(x.workspaceId, x.who.name, 'Made a backup'); return b },
    async 'backups.restore'(x, a) {
      const id = text(a.backupId, 'Backup', 40)
      const w = await newWorkspace(x.who, a.name, to => backups().restoreInto(x.workspaceId, id, to))
      await access.log(x.workspaceId, x.who.name, `Restored a backup as ${w.name}`)
      return w
    },
    async 'projects.list'(x): Promise<ProjectCard[]> { const { store } = x;
      const cards: ProjectCard[] = []
      for (const id of await store.projectIds()) {
        const s = await open(store, id)
        cards.push({ id, title: k.projectOf(s).data.title, progress: k.progressOf(s), updatedAt: s.events.at(-1)?.at ?? '', sample: k.conversationsOf(s).some(c => c.data.source.kind === 'sample') })
      }
      return cards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    async 'project.open'(x, a): Promise<ProjectView> { const { store } = x;
      const s = await open(store, pid(a))
      const conversations = k.conversationsOf(s), plans = k.plansOf(s), tasks = k.tasksOf(s)
      return {
        id: s.id, title: k.projectOf(s).data.title, progress: k.progressOf(s), conversations, plans, tasks,
        traces: traceAll(tasks, s.edges.values(), plans, conversations),
        history: await Promise.all(s.events.map(async ({ id, seq, type, actor, at, summary }) => ({ id, seq, type, at, summary, by: await byline(actor, x.who) }))),
      }
    },
    async 'project.rename'(x, a) { const { store } = x; await change(store, await open(store, pid(a)), x.me, c => k.renameProject(c, a.title as string)); return null },
    async 'project.delete'(x, a) { const { store } = x;
      const s = await open(store, pid(a))
      if (a.confirmTitle !== k.projectOf(s).data.title) throw new GenesisError('invalid', 'The project name does not match, so nothing was deleted.')
      await store.remove(s.id)
      await options.backups?.forget(x.workspaceId, s.id)
      await access.log(x.workspaceId, x.who.name, 'Deleted a project')
      return null
    },
    async 'conversation.preview'(_x, a) { return parseConversation(text(a.text, 'The conversation', LIMITS.conversationText, 0)) },
    async 'conversation.collect'(x, a) { const { store } = x;
      const parsed = parseConversation(text(a.text, 'The conversation', LIMITS.conversationText))
      if (!parsed.length) throw new GenesisError('invalid', 'There are no messages in that text.')
      checkMessages(parsed.map((m, i) => ({ ...m, id: `msg_${i}` })))
      const source = checkSource(a.source)
      const title = k.cleanTitle(a.title, 'The project name')
      const existing = a.projectId === undefined ? null : await open(store, pid(a))
      const state = existing ?? k.emptyState(env.id('proj'))
      return change(store, state, x.me, async c => {
        if (!existing) await k.createProject(c, title)
        return { projectId: state.id, conversationId: await k.collectConversation(c, { title, source, messages: parsed }) }
      })
    },
    async 'plan.offline'(x, a) { const { store } = x;
      const s = await open(store, pid(a))
      const conv = conversation(s, checkId(a.conversationId, 'Conversation'))
      const draft = planFromRules(conv.data.messages)
      if (!draft.items.length) throw new GenesisError('invalid', 'The offline rules found no sentence that states a task. You can bring a plan from an assistant, or add tasks on the board.')
      const actor: k.Actor = { kind: 'agent', id: 'hero-offline-rules', grant: { projectId: s.id, conversationId: conv.id, expiresAt: new Date(Date.parse(env.now()) + GRANT_MS).toISOString() } }
      return { planId: await change(store, s, actor, c => k.proposePlan(c, conv.id, 'offline-rules', draft)) }
    },
    async 'plan.prompt'(x, a) { const { store } = x;
      return { prompt: handoffPrompt(conversation(await open(store, pid(a)), checkId(a.conversationId, 'Conversation')).data.messages) }
    },
    async 'plan.import'(x, a) { const { store } = x;
      const s = await open(store, pid(a))
      const conv = conversation(s, checkId(a.conversationId, 'Conversation'))
      const draft = readHandoff(text(a.text, 'The plan', 500_000), conv.data.messages)
      return { planId: await change(store, s, x.me, c => k.proposePlan(c, conv.id, 'manual-import', draft)) }
    },
    async 'plan.accept'(x, a) { const { store } = x;
      const picks = list(a.picks, 'Chosen tasks', LIMITS.planItems).map(p => { const r = rec(p, 'Chosen task'); return { itemId: checkId(r.itemId, 'Chosen task'), title: r.title as string } })
      return { taskIds: await change(store, await open(store, pid(a)), x.me, c => k.acceptPlan(c, checkId(a.planId, 'Plan'), int(a.version, 'Version', 1), picks)) }
    },
    async 'task.add'(x, a) { const { store } = x; return { taskId: await change(store, await open(store, pid(a)), x.me, c => k.addTask(c, a.title as string)) } },
    async 'task.rename'(x, a) { const { store } = x; await change(store, await open(store, pid(a)), x.me, c => k.renameTask(c, checkId(a.taskId, 'Task'), int(a.version, 'Version', 1), a.title as string)); return null },
    async 'task.move'(x, a) { const { store } = x; await change(store, await open(store, pid(a)), x.me, c => k.moveTask(c, checkId(a.taskId, 'Task'), int(a.version, 'Version', 1), oneOf(a.status, TASK_STATUSES, 'Status'))); return null },
    async 'copy.export'(x, a) { const { store } = x; await access.log(x.workspaceId, x.who.name, 'Took a copy of a project'); return exportProject(await open(store, pid(a)), version, env.now()) },
    async 'copy.inspect'(x, a) { const { store } = x; return inspect(store, a.file) },
    async 'copy.restore'(x, a) { const { store } = x; return restore(store, a.file) },
    async 'capsule.get'(x): Promise<Capsule> { const { store } = x;
      const saved = (await store.getMeta(`capsule:${x.who.id}`)) ?? (x.grant.role === 'owner' ? await store.getMeta('capsule') : undefined)
      if (saved === undefined) return EMPTY_CAPSULE
      let c: Capsule
      try { c = readCapsule(rec(saved, 'Capsule')) } catch { return EMPTY_CAPSULE }
      // Check again what the ids point at: the project or task may be gone since the capsule was saved.
      const s = c.projectId ? await loadState(store, c.projectId) : null
      if (!s) return { ...c, projectId: null, taskId: null, app: c.projectId && c.app !== 'copies' && c.app !== 'workspace' ? 'home' : c.app }
      return c.taskId && s.objects.get(c.taskId)?.kind !== 'task' ? { ...c, taskId: null } : c
    },
    async 'capsule.save'(x, a) { const { store } = x; await store.setMeta(`capsule:${x.who.id}`, readCapsule(a)); return null },
  }

  async function run(who: Principal, workspaceId: string, name: string, args: unknown): Promise<unknown> {
    const a = rec(args ?? {}, 'Request')
    if (name === 'workspaces.list') {
      const mine = await listFor(who)
      return mine.length ? mine : [await newWorkspace(who, 'Main')]
    }
    if (name === 'workspaces.create') return newWorkspace(who, a.name)
    if (!Object.hasOwn(handlers, name)) throw new GenesisError('not-found', 'Genesis does not know that request.')
    const op = name as Scoped, id = checkId(workspaceId, 'Workspace')
    // Looked up on every call, so taking a right away works at once.
    const grant = await access.grant(who.id, id)
    need(grant, NEEDS[op])
    return handlers[op]({ store: await registry.open(id), who, workspaceId: id, me: { kind: 'person', id: who.id }, grant: grant! }, a)
  }

  let queue: Promise<unknown> = Promise.resolve()
  return {
    call(who, workspaceId, name, args) {
      // One at a time: two quick clicks never race. Other windows are caught by expectedSeq.
      const next = queue.then(async (): Promise<Reply<unknown>> => {
        try { return { ok: true, result: await run(who, workspaceId, name, args) } } catch (e) {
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
    app: oneOf(r.app, ['home', 'collect', 'hero', 'board', 'atlas', 'copies', 'workspace'] as const, 'App'),
    view: oneOf(r.view, ['list', 'kanban', 'history'] as const, 'View'),
    projectId: r.projectId === null ? null : checkId(r.projectId, 'Project'),
    taskId: r.taskId === null ? null : checkId(r.taskId, 'Task'),
    draft: { title: text(d.title, 'Draft name', 1000, 0), text: text(d.text, 'Draft', LIMITS.conversationText, 0) },
  }
}
