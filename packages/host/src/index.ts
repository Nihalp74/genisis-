import { appHandlers, type AppCalls, type Handler } from './apps.ts'
import { worldHandlers, type WorldCalls } from './worlds.ts'
export type { WorldCard } from './worlds.ts'
export type { AppCard, CatalogEntry, DraftCard, OpenApp } from './apps.ts'
import {
  GenesisError, LIMITS, checkMessages, checkSource, id as checkId, int, list, oneOf, record as rec, text, TASK_STATUSES,
  type ConversationObject, type ErrorCode, type GenesisEvent, type NoteObject, type PlanObject, type ProjectExport,
  type ReviewObject, type RuleObject, type RunObject, type TaskObject, type Verdict, VERDICTS, passagesOf,
} from '@genesis/contracts'
import { ROLES, localAccess, require as need, type Access, type Grant, type Invitation, type LogEntry, type Member, type Permission, type Principal } from '@genesis/identity'
import * as k from '@genesis/kernel'
import { CHECKER, checkPlan, handoffPrompt, parseConversation, planFromRules, readHandoff, readReview, reviewPrompt } from '@genesis/hero'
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
export const APPS = ['home', 'collect', 'hero', 'board', 'atlas', 'apps', 'forge', 'cosmos', 'copies', 'workspace'] as const
export type AppName = (typeof APPS)[number]
export interface Capsule {
  app: AppName
  /** A second app open next to the first, and how much of the width the first one takes. */
  beside: AppName | null
  split: number
  view: 'list' | 'kanban' | 'history' | 'pulse'
  projectId: string | null
  taskId: string | null
  /** The installed app and the FORGE draft that were open. */
  installId: string | null
  draftId: string | null
  worldId: string | null
  draft: { title: string; text: string }
}
export const EMPTY_CAPSULE: Capsule = { app: 'home', beside: null, split: 50, view: 'list', projectId: null, taskId: null, installId: null, draftId: null, worldId: null, draft: { title: '', text: '' } }

export interface ProjectCard { id: string; title: string; progress: k.Progress; updatedAt: string; sample: boolean; /** The task to carry on with: one already started, or else the first still to do. */ next: string | null }
export interface ProjectView {
  id: string; title: string; progress: k.Progress
  conversations: ConversationObject[]; notes: NoteObject[]; plans: PlanObject[]; reviews: ReviewObject[]
  tasks: TaskObject[]; removed: TaskObject[]
  /** on is this workspace's own choice and does not travel with the project. */
  rules: (RuleObject & { on: boolean })[]; runs: RunObject[]
  traces: Trace[]
  history: (Pick<GenesisEvent, 'id' | 'seq' | 'type' | 'at' | 'summary'> & { by: string })[]
}

/** Every operation the interface can ask for, with its input and result. */
export interface Calls extends AppCalls, WorldCalls {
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
  'plan.import': [{ projectId: string; conversationId: string; text: string; author?: string }, { planId: string }]
  'plan.accept': [{ projectId: string; planId: string; version: number; picks: { itemId: string; title: string }[] }, { taskIds: string[] }]
  'review.offline': [{ projectId: string; planId: string }, { reviewId: string }]
  'review.prompt': [{ projectId: string; planId: string }, { prompt: string }]
  'review.import': [{ projectId: string; planId: string; text: string; author: string }, { reviewId: string }]
  'review.add': [{ projectId: string; planId: string; itemId: string | null; verdict: Verdict; title?: string; reason: string }, { reviewId: string }]
  'review.settle': [{ projectId: string; reviewId: string; version: number; planVersion: number; approve: string[]; dismiss: string[] }, null]
  'note.add': [{ projectId?: string; title: string; text: string; fileName?: string }, { projectId: string; noteId: string }]
  'note.edit': [{ projectId: string; noteId: string; version: number; title: string; text: string }, null]
  'passage.task': [{ projectId: string; sourceId: string; passageId: string; title: string }, { taskId: string }]
  'passage.link': [{ projectId: string; sourceId: string; passageId: string; taskId: string }, null]
  'task.remove': [{ projectId: string; taskId: string; version: number }, null]
  'task.return': [{ projectId: string; taskId: string }, null]
  'rule.add': [{ projectId: string; taskId: string | null; addTitle: string; limit: number }, { ruleId: string }]
  'rule.set': [{ projectId: string; ruleId: string; on: boolean }, null]
  'rule.remove': [{ projectId: string; ruleId: string }, null]
  'rules.stop': [Record<string, never>, { stopped: number }]
  'run.undo': [{ projectId: string; runId: string }, null]
  'task.add': [{ projectId: string; title: string }, { taskId: string }]
  'task.rename': [{ projectId: string; taskId: string; version: number; title: string }, null]
  'task.move': [{ projectId: string; taskId: string; version: number; status: 'todo' | 'doing' | 'done' }, { ran: number }]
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
  'review.offline': 'review', 'review.prompt': 'export', 'review.import': 'review', 'review.add': 'review', 'review.settle': 'write',
  'note.add': 'write', 'note.edit': 'write', 'passage.task': 'write', 'passage.link': 'write', 'task.remove': 'write', 'task.return': 'write',
  'rule.add': 'write', 'rule.set': 'write', 'rule.remove': 'write', 'rules.stop': 'write', 'run.undo': 'write',
  'copy.export': 'export', 'copy.inspect': 'write', 'copy.restore': 'write',
  'capsule.get': 'read', 'capsule.save': 'read',
  'forge.list': 'read', 'forge.open': 'read', 'forge.create': 'write', 'forge.save': 'write', 'forge.revert': 'write', 'forge.delete': 'write', 'forge.export': 'export',
  'catalog.list': 'read', 'catalog.add': 'write', 'catalog.remove': 'write',
  'cosmos.list': 'read', 'cosmos.open': 'read', 'cosmos.replay': 'read', 'cosmos.create': 'write', 'cosmos.run': 'write', 'cosmos.play': 'write', 'cosmos.catchUp': 'write',
  'cosmos.hours': 'write', 'cosmos.branch': 'write', 'cosmos.delete': 'write', 'cosmos.compare': 'write', 'cosmos.forget': 'write',
  'apps.list': 'read', 'apps.open': 'read', 'apps.install': 'write', 'apps.remove': 'write', 'apps.save': 'write', 'apps.finish': 'write', 'apps.send': 'write',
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
    const result = await fn({ state, env, actor, activeRules: await activeRules(store) })
    const events = state.events.slice(from)
    if (events.length) {
      const objects = new Map(), edges = []
      for (const e of events) for (const c of e.changes) c.op === 'put' ? objects.set(c.object.id, c.object) : edges.push(c.edge)
      await store.append({ projectId: state.id, expectedSeq: from, events, objects: [...objects.values()], edges })
    }
    return result
  }
  const activeRules = async (store: ProfileStore) => { const v = await store.getMeta('rules'); return new Set(Array.isArray(v) ? v.filter(x => typeof x === 'string') : []) }
  const conversation = (state: k.ProjectState, id: string) => k.getSource({ state, env, actor: { kind: 'person', id: '' } }, id)
  const planIn = (s: k.ProjectState, v: unknown) => {
    const plan = k.plansOf(s).find(p => p.id === checkId(v, 'Plan'))
    if (!plan) throw new GenesisError('not-found', 'That plan is not in this project.')
    return { plan, passages: passagesOf(conversation(s, plan.data.conversationId)) }
  }
  const agent = (id: string, projectId: string, conversationId: string): k.Actor => ({ kind: 'agent', id, grant: { projectId, conversationId, expiresAt: new Date(Date.parse(env.now()) + GRANT_MS).toISOString() } })

  const AGENTS: Record<string, string> = { 'agent:hero-offline-rules': 'HERO offline rules', 'agent:hero-offline-checks': 'HERO offline checks' }
  async function byline(actor: string, who: Principal): Promise<string> {
    if (actor === `person:${who.id}`) return 'You'
    if (actor.startsWith('rule:')) return 'Pulse'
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

  const pid = (a: Record<string, unknown>) => checkId(a.projectId, 'Project')
  const handlers: Record<Scoped, Handler> = {
    ...appHandlers({ env, access, open, change }),
    ...worldHandlers({ env, access }),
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
        const tasks = k.tasksOf(s)
        const next = tasks.find(t => t.data.status === 'doing') ?? tasks.find(t => t.data.status === 'todo')
        cards.push({ id, title: k.projectOf(s).data.title, next: next?.data.title ?? null, progress: k.progressOf(s), updatedAt: s.events.at(-1)?.at ?? '', sample: k.conversationsOf(s).some(c => c.data.source.kind === 'sample') })
      }
      return cards.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    },
    async 'project.open'(x, a): Promise<ProjectView> { const { store } = x;
      const s = await open(store, pid(a))
      const conversations = k.conversationsOf(s), plans = k.plansOf(s), tasks = k.tasksOf(s), on = await activeRules(store)
      return {
        id: s.id, title: k.projectOf(s).data.title, progress: k.progressOf(s), conversations, plans, tasks,
        notes: k.notesOf(s), reviews: k.reviewsOf(s), removed: k.allTasksOf(s).filter(t => t.data.removed),
        rules: k.rulesOf(s).map(r => ({ ...r, on: on.has(r.id) })), runs: k.runsOf(s),
        traces: traceAll(tasks, s.edges.values(), plans, (id, version) => k.sourceAt(s, id, version ?? s.objects.get(id)?.version ?? 0)),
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
      const draft = planFromRules(passagesOf(conv))
      if (!draft.items.length) throw new GenesisError('invalid', 'The offline rules found no sentence that states a task. You can bring a plan from an assistant, or add tasks on the board.')
      return { planId: await change(store, s, agent('hero-offline-rules', s.id, conv.id), c => k.proposePlan(c, conv.id, 'offline-rules', draft)) }
    },
    async 'plan.prompt'(x, a) { const { store } = x;
      return { prompt: handoffPrompt(passagesOf(conversation(await open(store, pid(a)), checkId(a.conversationId, 'Conversation')))) }
    },
    async 'plan.import'(x, a) { const { store } = x;
      const s = await open(store, pid(a))
      const conv = conversation(s, checkId(a.conversationId, 'Conversation'))
      const draft = readHandoff(text(a.text, 'The plan', 500_000), passagesOf(conv))
      return { planId: await change(store, s, x.me, c => k.proposePlan(c, conv.id, 'manual-import', draft, typeof a.author === 'string' && a.author.trim() ? a.author.trim() : undefined)) }
    },
    async 'plan.accept'(x, a) { const { store } = x;
      const picks = list(a.picks, 'Chosen tasks', LIMITS.planItems).map(p => { const r = rec(p, 'Chosen task'); return { itemId: checkId(r.itemId, 'Chosen task'), title: r.title as string } })
      return { taskIds: await change(store, await open(store, pid(a)), x.me, c => k.acceptPlan(c, checkId(a.planId, 'Plan'), int(a.version, 'Version', 1), picks)) }
    },
    async 'review.offline'(x, a) {
      const { store } = x, s = await open(store, pid(a)), { plan, passages } = planIn(s, a.planId)
      if (!plan.data.items.some(i => i.state === 'open')) throw new GenesisError('invalid', 'Nothing in this plan is waiting for a decision.')
      return { reviewId: await change(store, s, agent('hero-offline-checks', s.id, plan.data.conversationId), c => k.recordReview(c, plan.id, 'offline-checks', CHECKER, checkPlan(plan.data.items, passages))) }
    },
    async 'review.prompt'(x, a) { const { plan, passages } = planIn(await open(x.store, pid(a)), a.planId); return { prompt: reviewPrompt(plan.data.items, passages) } },
    async 'review.import'(x, a) {
      const s = await open(x.store, pid(a)), { plan, passages } = planIn(s, a.planId)
      const found = readReview(text(a.text, 'The review', 500_000), plan.data.items, passages)
      return { reviewId: await change(x.store, s, x.me, c => k.recordReview(c, plan.id, 'manual-import', text(a.author, 'The reviewer’s name', 60), found)) }
    },
    async 'review.add'(x, a) {
      const s = await open(x.store, pid(a)), { plan } = planIn(s, a.planId), verdict = oneOf(a.verdict, VERDICTS, 'Verdict')
      const titled = verdict === 'change' || verdict === 'add'
      return { reviewId: await change(x.store, s, x.me, c => k.recordReview(c, plan.id, 'person', x.who.name, [{ itemId: verdict === 'add' ? null : checkId(a.itemId, 'Task'), verdict, reason: a.reason as string, ...(titled && { title: a.title as string }) }])) }
    },
    async 'review.settle'(x, a) {
      const ids = (v: unknown) => list(v, 'Points', LIMITS.findings).map(i => checkId(i, 'Point'))
      await change(x.store, await open(x.store, pid(a)), x.me, c => k.settleReview(c, checkId(a.reviewId, 'Review'), int(a.version, 'Version', 1), int(a.planVersion, 'Plan version', 1), { approve: ids(a.approve), dismiss: ids(a.dismiss) }))
      return null
    },
    async 'note.add'(x, a) {
      const body = text(a.text, 'The note', LIMITS.conversationText), title = k.cleanTitle(a.title, 'The name')
      const existing = a.projectId === undefined ? null : await open(x.store, pid(a)), state = existing ?? k.emptyState(env.id('proj'))
      return change(x.store, state, x.me, async c => {
        if (!existing) await k.createProject(c, title)
        return { projectId: state.id, noteId: await k.addNote(c, { title, body, source: a.fileName === undefined ? { kind: 'typed' } : { kind: 'file', name: text(a.fileName, 'The file name') } }) }
      })
    },
    async 'note.edit'(x, a) { await change(x.store, await open(x.store, pid(a)), x.me, c => k.editNote(c, checkId(a.noteId, 'Note'), int(a.version, 'Version', 1), a.title as string, text(a.text, 'The note', LIMITS.conversationText))); return null },
    async 'passage.task'(x, a) { return { taskId: await change(x.store, await open(x.store, pid(a)), x.me, c => k.taskFromPassage(c, checkId(a.sourceId, 'Source'), checkId(a.passageId, 'Passage'), a.title as string)) } },
    async 'passage.link'(x, a) { await change(x.store, await open(x.store, pid(a)), x.me, c => k.linkTask(c, checkId(a.taskId, 'Task'), checkId(a.sourceId, 'Source'), checkId(a.passageId, 'Passage'))); return null },
    async 'task.remove'(x, a) { await change(x.store, await open(x.store, pid(a)), x.me, c => k.removeTask(c, checkId(a.taskId, 'Task'), int(a.version, 'Version', 1))); return null },
    async 'task.return'(x, a) { await change(x.store, await open(x.store, pid(a)), x.me, c => k.returnTask(c, checkId(a.taskId, 'Task'))); return null },
    async 'rule.add'(x, a) {
      const ruleId = await change(x.store, await open(x.store, pid(a)), x.me, c => k.addRule(c, { taskId: a.taskId === null ? null : checkId(a.taskId, 'Task'), addTitle: a.addTitle as string, limit: a.limit as number }))
      await x.store.setMeta('rules', [...await activeRules(x.store), ruleId])
      return { ruleId }
    },
    async 'rule.set'(x, a) {
      const s = await open(x.store, pid(a)), ruleId = checkId(a.ruleId, 'Rule'), rules = await activeRules(x.store)
      if (!k.rulesOf(s).some(r => r.id === ruleId)) throw new GenesisError('not-found', 'That rule is not in this project.')
      a.on === true ? rules.add(ruleId) : rules.delete(ruleId)
      await x.store.setMeta('rules', [...rules])
      return null
    },
    async 'rule.remove'(x, a) { await change(x.store, await open(x.store, pid(a)), x.me, c => k.removeRule(c, checkId(a.ruleId, 'Rule'))); return null },
    async 'rules.stop'(x) {
      const stopped = (await activeRules(x.store)).size
      await x.store.setMeta('rules', [])
      await access.log(x.workspaceId, x.who.name, 'Stopped every Pulse rule')
      return { stopped }
    },
    async 'run.undo'(x, a) { await change(x.store, await open(x.store, pid(a)), x.me, c => k.undoRun(c, checkId(a.runId, 'Run'))); return null },
    async 'task.add'(x, a) { const { store } = x; return { taskId: await change(store, await open(store, pid(a)), x.me, c => k.addTask(c, a.title as string)) } },
    async 'task.rename'(x, a) { const { store } = x; await change(store, await open(store, pid(a)), x.me, c => k.renameTask(c, checkId(a.taskId, 'Task'), int(a.version, 'Version', 1), a.title as string)); return null },
    async 'task.move'(x, a) { const { store } = x; return { ran: await change(store, await open(store, pid(a)), x.me, c => k.moveTask(c, checkId(a.taskId, 'Task'), int(a.version, 'Version', 1), oneOf(a.status, TASK_STATUSES, 'Status'))) } },
    async 'copy.export'(x, a) { const { store } = x; await access.log(x.workspaceId, x.who.name, 'Took a copy of a project'); return exportProject(await open(store, pid(a)), version, env.now()) },
    async 'copy.inspect'(x, a) { const { store } = x; return inspect(store, a.file) },
    async 'copy.restore'(x, a) { const { store } = x; return restore(store, a.file) },
    async 'capsule.get'(x): Promise<Capsule> { const { store } = x;
      const saved = (await store.getMeta(`capsule:${x.who.id}`)) ?? (x.grant.role === 'owner' ? await store.getMeta('capsule') : undefined)
      if (saved === undefined) return EMPTY_CAPSULE
      let c: Capsule
      try { c = readCapsule(rec(saved, 'Capsule')) } catch { return EMPTY_CAPSULE }
      const has = async (key: string, id: string | null) => { const v = id && await store.getMeta(key); return Array.isArray(v) && v.some(x => x === id || x?.id === id) ? id : null }
      c = { ...c, installId: await has('apps', c.installId), draftId: await has('forge', c.draftId), worldId: await has('cosmos', c.worldId) }
      // Check again what the ids point at: the project or task may be gone since the capsule was saved.
      const s = c.projectId ? await loadState(store, c.projectId) : null
      const needs = (app: AppName | null) => app === 'hero' || app === 'board' || app === 'atlas'
      if (!s) return { ...c, projectId: null, taskId: null, beside: c.projectId && needs(c.beside) ? null : c.beside, app: c.projectId && needs(c.app) ? 'home' : c.app }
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
  const app = oneOf(r.app, APPS, 'App')
  // Views saved before 0.4.0 hold one app only.
  const beside = r.beside === undefined || r.beside === null ? null : oneOf(r.beside, APPS, 'Second app')
  const split = r.split === undefined ? 50 : r.split
  if (typeof split !== 'number' || !(split >= 30 && split <= 70)) throw new GenesisError('invalid', 'The split must be between 30 and 70.')
  return {
    app, beside: beside === app ? null : beside, split: Math.round(split),
    view: oneOf(r.view, ['list', 'kanban', 'history', 'pulse'] as const, 'View'),
    projectId: r.projectId === null ? null : checkId(r.projectId, 'Project'),
    taskId: r.taskId === null ? null : checkId(r.taskId, 'Task'),
    installId: r.installId == null ? null : checkId(r.installId, 'App'), draftId: r.draftId == null ? null : checkId(r.draftId, 'App'), worldId: r.worldId == null ? null : checkId(r.worldId, 'Town'),
    draft: { title: text(d.title, 'Draft name', 1000, 0), text: text(d.text, 'Draft', LIMITS.conversationText, 0) },
  }
}
