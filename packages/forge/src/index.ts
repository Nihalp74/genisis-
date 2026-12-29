/** FORGE: checklist apps described as data. An app is never code, so nothing in one can run by itself. */
import { GenesisError, canonical, sha256 } from '@genesis/contracts'

export const APP_FORMAT = 'genesis.app'
export const APP_LIMITS = { sections: 30, items: 200, text: 300, about: 500, bytes: 100_000, answer: 5000, revisions: 50, drafts: 100, listings: 100, installs: 50, past: 50 } as const

export type AppPermission = 'tasks.read' | 'tasks.add'
export const APP_PERMISSIONS: readonly AppPermission[] = ['tasks.read', 'tasks.add']
/** What a person is told before they install. */
export const PERMISSION_MEANS: Record<AppPermission, string> = {
  'tasks.read': 'See the names of open tasks in the project you choose',
  'tasks.add': 'Add tasks to the project you choose, when you press its button',
}

export interface AppItem { id: string; kind: 'check' | 'text'; text: string }
export interface AppSection { id: string; title: string; from?: 'open-tasks'; items: AppItem[] }
export interface AppDef {
  format: typeof APP_FORMAT; schema: 1
  name: string; about: string
  permissions: AppPermission[]
  sections: AppSection[]
  /** The words on a button that adds unticked items to the board. No button when absent. */
  addTasks?: string
}
export interface Problem { where: string; what: string; level: 'error' | 'warning' }

const SLUG = /^[a-z0-9][a-z0-9-]{0,39}$/
type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => v !== null && typeof v === 'object' && !Array.isArray(v)

export function needsOf(def: Pick<AppDef, 'sections' | 'addTasks'>): AppPermission[] {
  return APP_PERMISSIONS.filter(p => (p === 'tasks.read' ? def.sections.some(s => s.from === 'open-tasks') : def.addTasks !== undefined))
}

/** Checks a definition and reports everything wrong with it at once. */
export function findProblems(raw: unknown): Problem[] {
  const out: Problem[] = []
  const no = (where: string, what: string) => { out.push({ where, what, level: 'error' }) }
  const str = (v: unknown, where: string, max: number, min = 1) => {
    if (typeof v !== 'string') no(where, 'must be text')
    else if (v.trim().length < min) no(where, 'is empty')
    else if (v.length > max) no(where, `is longer than ${max} characters`)
  }
  const only = (r: Rec, keys: string[], where: string) => { for (const k of Object.keys(r)) if (!keys.includes(k)) no(where, `has a field Genesis does not know: ${k.slice(0, 40)}`) }
  if (!isRec(raw)) return [{ where: 'The app', what: 'must be an object', level: 'error' }]
  only(raw, ['format', 'schema', 'name', 'about', 'permissions', 'sections', 'addTasks'], 'The app')
  if (raw.format !== APP_FORMAT) no('format', `must be “${APP_FORMAT}”`)
  if (raw.schema !== 1) no('schema', typeof raw.schema === 'number' && raw.schema > 1 ? 'is from a newer version of Genesis' : 'must be 1')
  str(raw.name, 'The name', 80)
  str(raw.about, 'The description', APP_LIMITS.about, 0)
  if (raw.addTasks !== undefined) str(raw.addTasks, 'The button text', 60)
  const asked = Array.isArray(raw.permissions) ? raw.permissions : (no('permissions', 'must be a list'), [])
  for (const p of asked) if (!APP_PERMISSIONS.includes(p as AppPermission)) no('permissions', `asks for something Genesis does not offer: ${String(p).slice(0, 40)}`)
  if (new Set(asked).size !== asked.length) no('permissions', 'names one permission twice')
  const seen = new Set<string>()
  const slug = (v: unknown, where: string) => {
    if (typeof v !== 'string' || !SLUG.test(v)) no(where, 'needs an id of small letters, numbers and hyphens')
    else if (seen.has(v)) no(where, `uses the id “${v}” again`)
    else seen.add(v)
  }
  const sections = Array.isArray(raw.sections) ? raw.sections : (no('sections', 'must be a list'), [])
  if (Array.isArray(raw.sections) && !sections.length) no('The app', 'has no sections')
  if (sections.length > APP_LIMITS.sections) no('The app', `has more than ${APP_LIMITS.sections} sections`)
  let items = 0
  sections.slice(0, APP_LIMITS.sections).forEach((s: unknown, i) => {
    const at = `Section ${i + 1}`
    if (!isRec(s)) return no(at, 'must be an object')
    only(s, ['id', 'title', 'from', 'items'], at)
    slug(s.id, at)
    str(s.title, `${at} title`, APP_LIMITS.text)
    if (s.from !== undefined && s.from !== 'open-tasks') no(at, 'can only be filled from “open-tasks”')
    const mine = Array.isArray(s.items) ? s.items : (no(`${at} items`, 'must be a list'), [])
    if (s.from === undefined && Array.isArray(s.items) && !mine.length) no(at, 'has no items')
    if (s.from !== undefined && mine.length) no(at, 'is filled from the project, so it cannot have items of its own')
    items += mine.length
    mine.slice(0, APP_LIMITS.items).forEach((x: unknown, j) => {
      const w = `${at}, item ${j + 1}`
      if (!isRec(x)) return no(w, 'must be an object')
      only(x, ['id', 'kind', 'text'], w)
      slug(x.id, w)
      if (x.kind !== 'check' && x.kind !== 'text') no(w, 'must be a “check” or a “text” item')
      str(x.text, w, APP_LIMITS.text)
    })
  })
  if (items > APP_LIMITS.items) no('The app', `has more than ${APP_LIMITS.items} items`)
  if (!out.length) {
    const def = raw as unknown as AppDef, needs = needsOf(def)
    for (const p of needs) if (!def.permissions.includes(p)) no('permissions', p === 'tasks.read' ? 'must include “tasks.read”, because a section lists open tasks' : 'must include “tasks.add”, because there is a button that adds tasks')
    for (const p of def.permissions) if (!needs.includes(p)) out.push({ where: 'permissions', what: `asks for “${p}” but never uses it`, level: 'warning' })
    if (JSON.stringify(def).length > APP_LIMITS.bytes) no('The app', 'is too large')
  }
  return out
}

export function checkApp(raw: unknown): AppDef {
  const p = findProblems(raw).find(x => x.level === 'error')
  if (p) throw new GenesisError('invalid', `${p.where} ${p.what}.`)
  return JSON.parse(JSON.stringify(raw)) as AppDef
}
export const appDigest = (def: AppDef): Promise<string> => sha256(canonical(def))

/** What changed between two revisions, in words. */
export function describeChange(a: AppDef, b: AppDef): string {
  const out: string[] = []
  const items = (d: AppDef) => new Map(d.sections.flatMap(s => s.items.map(i => [i.id, canonical([s.id, i])] as const)))
  const sections = (d: AppDef) => new Map(d.sections.map(s => [s.id, canonical([s.title, s.from ?? null])]))
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`
  const diff = (x: Map<string, string>, y: Map<string, string>, one: string) => {
    const added = [...y.keys()].filter(i => !x.has(i)).length, gone = [...x.keys()].filter(i => !y.has(i)).length, other = [...y].filter(([i, v]) => x.has(i) && x.get(i) !== v).length
    if (added) out.push(`added ${n(added, one)}`)
    if (gone) out.push(`removed ${n(gone, one)}`)
    if (other) out.push(`changed ${n(other, one)}`)
  }
  if (a.name !== b.name) out.push('renamed the app')
  if (a.about !== b.about) out.push('changed the description')
  diff(sections(a), sections(b), 'section')
  diff(items(a), items(b), 'item')
  if (canonical(a.permissions) !== canonical(b.permissions)) out.push('changed the permissions')
  if (a.addTasks !== b.addTasks) out.push('changed the button')
  if (!out.length && canonical(a) !== canonical(b)) out.push('changed the order')
  const s = out.join(', ')
  return s ? s[0]!.toUpperCase() + s.slice(1) : 'No change'
}

export interface Revision { n: number; at: string; by: string; note: string; def: AppDef }
export interface AppDraft { id: string; version: number; revisions: Revision[] }
export const latest = (d: AppDraft): Revision => d.revisions.at(-1)!

function push(d: AppDraft, def: AppDef, note: string, at: string, by: string): AppDraft {
  const n = latest(d).n + 1
  return { ...d, version: d.version + 1, revisions: [...d.revisions, { n, at, by, note, def }].slice(-APP_LIMITS.revisions) }
}
export function newDraft(id: string, raw: unknown, note: string, at: string, by: string): AppDraft {
  return { id, version: 1, revisions: [{ n: 1, at, by, note, def: checkApp(raw) }] }
}
function current(d: AppDraft, version: number): void {
  if (d.version !== version) throw new GenesisError('conflict', 'This app was changed somewhere else. Look at the newer version, then try again.')
}
export function saveDraft(d: AppDraft, version: number, raw: unknown, at: string, by: string): AppDraft {
  current(d, version)
  const def = checkApp(raw), was = latest(d).def
  if (canonical(def) === canonical(was)) throw new GenesisError('conflict', 'Nothing has changed since the last revision.')
  return push(d, def, describeChange(was, def), at, by)
}
/** Going back adds a revision. Nothing in between is lost. */
export function revertDraft(d: AppDraft, version: number, n: number, at: string, by: string): AppDraft {
  current(d, version)
  const old = d.revisions.find(r => r.n === n)
  if (!old) throw new GenesisError('not-found', 'That revision is not kept any more.')
  if (canonical(old.def) === canonical(latest(d).def)) throw new GenesisError('conflict', 'The app is already the same as that revision.')
  return push(d, old.def, `Went back to revision ${n}`, at, by)
}

/** An entry in this workspace's catalog. It does nothing until someone installs it. */
export interface Listing { id: string; draftId: string | null; release: number; def: AppDef; digest: string; publisher: string; addedAt: string }
export interface AppRun { id: string; startedAt: string; finishedAt: string | null; ticks: string[]; answers: Record<string, string>; sent: string[] }
export interface InstalledApp {
  id: string; listingId: string; release: number; def: AppDef; digest: string; publisher: string
  /** Copied from what the person agreed to. The definition alone gives an app nothing. */
  granted: AppPermission[]
  installedAt: string; version: number; run: AppRun; past: AppRun[]
}
export const newRun = (id: string, at: string): AppRun => ({ id, startedAt: at, finishedAt: null, ticks: [], answers: {}, sent: [] })

export const itemsOf = (def: AppDef): AppItem[] => def.sections.flatMap(s => s.items)
/** Keeps only what the app can hold: ticks on its own checks or on tasks it may see, and answers to its own questions. */
export function readRun(app: InstalledApp, ticks: unknown, answers: unknown): Pick<AppRun, 'ticks' | 'answers'> {
  const items = new Map(itemsOf(app.def).map(i => [i.id, i.kind]))
  const seesTasks = app.granted.includes('tasks.read') && app.def.sections.some(s => s.from === 'open-tasks')
  if (!Array.isArray(ticks) || ticks.length > 2000 || !isRec(answers)) throw new GenesisError('invalid', 'That is not a filled-in checklist.')
  for (const t of ticks) if (typeof t !== 'string' || !(items.get(t) === 'check' || (seesTasks && /^task_[A-Za-z0-9-]{1,80}$/.test(t)))) throw new GenesisError('invalid', 'A tick is on something that is not in this app.')
  const kept: Record<string, string> = {}
  for (const [k, v] of Object.entries(answers)) {
    if (items.get(k) !== 'text' || typeof v !== 'string' || v.length > APP_LIMITS.answer) throw new GenesisError('invalid', 'An answer does not belong to this app or is too long.')
    if (v) kept[k] = v
  }
  return { ticks: [...new Set(ticks as string[])], answers: kept }
}

const check = (id: string, text: string): AppItem => ({ id, kind: 'check', text })
export const blankApp = (): AppDef => ({ format: APP_FORMAT, schema: 1, name: 'New checklist', about: '', permissions: [], sections: [{ id: 'section-1', title: 'First steps', items: [check('item-1', 'First thing to check')] }] })

/** Two apps come with Genesis, so the catalog is useful before anyone has made one. */
export const BUNDLED: { id: string; release: number; def: AppDef }[] = [
  { id: 'list_genesis-weekly-review', release: 1, def: {
    format: APP_FORMAT, schema: 1, name: 'Weekly review', about: 'Look at what is open, decide what matters next week, and put anything you missed on the board.',
    permissions: ['tasks.read', 'tasks.add'], addTasks: 'Add unticked steps to the board',
    sections: [
      { id: 'open', title: 'Tick the tasks you have looked at', from: 'open-tasks', items: [] },
      { id: 'steps', title: 'Steps', items: [check('inbox', 'Go through notes and messages from this week'), check('waiting', 'Follow up on anything you are waiting for'), check('calendar', 'Check next week for dates and deadlines')] },
      { id: 'thoughts', title: 'In your own words', items: [{ id: 'win', kind: 'text', text: 'What went well?' }, { id: 'focus', kind: 'text', text: 'What matters most next week?' }] },
    ] } },
  { id: 'list_genesis-before-sharing', release: 1, def: {
    format: APP_FORMAT, schema: 1, name: 'Before you share', about: 'A short check before sending work to someone else.', permissions: [],
    sections: [{ id: 'check', title: 'Check', items: [check('names', 'No private names, numbers or addresses are left in it'), check('open', 'It opens on a different device'), check('fresh', 'Someone who has not seen it can tell what it is for')] }] } },
]
