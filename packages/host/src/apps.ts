import { GenesisError, canonical, id as checkId, int, list, text } from '@genesis/contracts'
import * as f from '@genesis/forge'
import type { Access, Grant, Principal } from '@genesis/identity'
import * as k from '@genesis/kernel'
import type { ProfileStore } from '@genesis/storage/types'

export interface In { store: ProfileStore; who: Principal; workspaceId: string; me: k.Actor; grant: Grant }
export type Handler = (x: In, a: Record<string, unknown>) => Promise<unknown>

export interface DraftCard { id: string; name: string; revision: number; changedAt: string }
export interface CatalogEntry extends f.Listing { bundled: boolean; installed: { id: string; release: number; granted: f.AppPermission[] } | null }
export interface AppCard { id: string; name: string; about: string; publisher: string }
export interface OpenApp { app: f.InstalledApp; tasks: { id: string; title: string }[] | null }

export interface AppCalls {
  'forge.list': [Record<string, never>, DraftCard[]]
  'forge.open': [{ draftId: string }, f.AppDraft]
  'forge.create': [{ def?: unknown }, { draftId: string }]
  'forge.save': [{ draftId: string; version: number; def: unknown }, f.AppDraft]
  'forge.revert': [{ draftId: string; version: number; revision: number }, f.AppDraft]
  'forge.delete': [{ draftId: string }, null]
  'forge.export': [{ draftId: string }, f.AppDef]
  'catalog.list': [Record<string, never>, CatalogEntry[]]
  'catalog.add': [{ draftId: string; version: number }, { listingId: string; release: number }]
  'catalog.remove': [{ listingId: string }, null]
  'apps.list': [Record<string, never>, AppCard[]]
  'apps.open': [{ installId: string; projectId: string | null }, OpenApp]
  /** digest and permissions are what the person was shown. Anything else is refused. */
  'apps.install': [{ listingId: string; digest: string; permissions: f.AppPermission[] }, { installId: string }]
  'apps.remove': [{ installId: string }, null]
  'apps.save': [{ installId: string; version: number; ticks: string[]; answers: Record<string, string> }, { version: number }]
  'apps.finish': [{ installId: string; version: number }, null]
  'apps.send': [{ installId: string; version: number; projectId: string }, { added: number }]
}

interface Tools {
  env: k.Env; access: Access
  open(store: ProfileStore, projectId: string): Promise<k.ProjectState>
  change<T>(store: ProfileStore, state: k.ProjectState, actor: k.Actor, fn: (c: k.Ctx) => Promise<T>): Promise<T>
}
const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

/** Apps belong to a workspace, not to a project, so they are kept beside the projects and never travel in a project copy. */
export function appHandlers({ env, access, open, change }: Tools): Record<keyof AppCalls, Handler> {
  const drafts = async (s: ProfileStore) => arr<string>(await s.getMeta('forge'))
  const listings = async (s: ProfileStore) => arr<f.Listing>(await s.getMeta('catalog'))
  const installs = async (s: ProfileStore) => arr<f.InstalledApp>(await s.getMeta('apps'))
  async function draft(s: ProfileStore, v: unknown): Promise<f.AppDraft> {
    const id = checkId(v, 'App'), d = (await drafts(s)).includes(id) ? await s.getMeta(`forge:${id}`) : null
    if (!d) throw new GenesisError('not-found', 'That app is not in this workspace.')
    return d as f.AppDraft
  }
  const keep = async (s: ProfileStore, d: f.AppDraft) => { await s.setMeta(`forge:${d.id}`, d); return d }
  async function catalog(s: ProfileStore): Promise<f.Listing[]> {
    const own = f.BUNDLED.map(async b => ({ ...b, draftId: null, digest: await f.appDigest(b.def), publisher: 'Genesis', addedAt: '' }))
    return [...(await listings(s)), ...(await Promise.all(own))]
  }
  /** Finds an installed app, changes it, and stores the whole list. */
  async function edit(s: ProfileStore, a: Record<string, unknown>, fn: (x: f.InstalledApp) => f.InstalledApp): Promise<f.InstalledApp> {
    const all = await installs(s), id = checkId(a.installId, 'App'), at = all.findIndex(x => x.id === id), app = all[at]
    if (!app) throw new GenesisError('not-found', 'That app is not installed here.')
    if (app.version !== int(a.version, 'Version', 1)) throw new GenesisError('conflict', 'This checklist was changed somewhere else. It now shows the newer version.')
    const next = { ...fn(app), version: app.version + 1 }
    all[at] = next
    await s.setMeta('apps', all)
    return next
  }

  return {
    async 'forge.list'({ store }): Promise<DraftCard[]> {
      const all = await Promise.all((await drafts(store)).map(id => draft(store, id)))
      return all.map(d => ({ id: d.id, name: f.latest(d).def.name, revision: f.latest(d).n, changedAt: f.latest(d).at })).sort((a, b) => b.changedAt.localeCompare(a.changedAt))
    },
    'forge.open': ({ store }, a) => draft(store, a.draftId),
    async 'forge.create'({ store, who }, a) {
      const ids = await drafts(store)
      if (ids.length >= f.APP_LIMITS.drafts) throw new GenesisError('invalid', `A workspace can hold ${f.APP_LIMITS.drafts} apps in FORGE. Delete one first.`)
      const d = f.newDraft(env.id('app'), a.def ?? f.blankApp(), a.def === undefined ? 'Started' : 'Opened from a file', env.now(), who.name)
      await keep(store, d)
      await store.setMeta('forge', [...ids, d.id])
      return { draftId: d.id }
    },
    'forge.save': async ({ store, who }, a) => keep(store, f.saveDraft(await draft(store, a.draftId), int(a.version, 'Version', 1), a.def, env.now(), who.name)),
    'forge.revert': async ({ store, who }, a) => keep(store, f.revertDraft(await draft(store, a.draftId), int(a.version, 'Version', 1), int(a.revision, 'Revision', 1), env.now(), who.name)),
    async 'forge.delete'({ store }, a) {
      const d = await draft(store, a.draftId)
      await store.setMeta('forge', (await drafts(store)).filter(i => i !== d.id))
      await store.setMeta(`forge:${d.id}`, null)
      return null
    },
    'forge.export': async ({ store }, a) => f.latest(await draft(store, a.draftId)).def,

    async 'catalog.list'({ store }): Promise<CatalogEntry[]> {
      const have = await installs(store)
      return (await catalog(store)).map(l => {
        const i = have.find(x => x.listingId === l.id)
        return { ...l, bundled: l.addedAt === '', installed: i ? { id: i.id, release: i.release, granted: i.granted } : null }
      })
    },
    async 'catalog.add'({ store, who, workspaceId }, a) {
      const d = await draft(store, a.draftId), def = f.latest(d).def, all = await listings(store), was = all.find(l => l.draftId === d.id)
      if (d.version !== int(a.version, 'Version', 1)) throw new GenesisError('conflict', 'This app was changed somewhere else. Look at the newer version, then try again.')
      f.checkApp(def)
      const digest = await f.appDigest(def)
      if (was?.digest === digest) throw new GenesisError('conflict', 'The catalog already has this revision.')
      if (!was && all.length >= f.APP_LIMITS.listings) throw new GenesisError('invalid', 'The catalog is full. Remove an app from it first.')
      const l: f.Listing = { id: was?.id ?? env.id('list'), draftId: d.id, release: (was?.release ?? 0) + 1, def, digest, publisher: who.name, addedAt: env.now() }
      await store.setMeta('catalog', was ? all.map(x => (x.id === was.id ? l : x)) : [l, ...all])
      await access.log(workspaceId, who.name, `Put ${def.name}, release ${l.release}, in the catalog`)
      return { listingId: l.id, release: l.release }
    },
    async 'catalog.remove'({ store, who, workspaceId }, a) {
      const id = checkId(a.listingId, 'App'), all = await listings(store), l = all.find(x => x.id === id)
      if (!l) throw new GenesisError('not-found', f.BUNDLED.some(b => b.id === id) ? 'This app comes with Genesis and stays in the catalog.' : 'That app is not in the catalog.')
      await store.setMeta('catalog', all.filter(x => x !== l))
      await access.log(workspaceId, who.name, `Took ${l.def.name} out of the catalog`)
      return null
    },

    async 'apps.list'({ store }): Promise<AppCard[]> { return (await installs(store)).map(i => ({ id: i.id, name: i.def.name, about: i.def.about, publisher: i.publisher })) },
    async 'apps.open'({ store }, a): Promise<OpenApp> {
      const id = checkId(a.installId, 'App'), app = (await installs(store)).find(x => x.id === id)
      if (!app) throw new GenesisError('not-found', 'That app is not installed here.')
      const reads = app.granted.includes('tasks.read') && a.projectId !== null
      return { app, tasks: reads ? k.tasksOf(await open(store, checkId(a.projectId, 'Project'))).filter(t => t.data.status !== 'done').map(t => ({ id: t.id, title: t.data.title })) : null }
    },
    async 'apps.install'({ store, who, workspaceId }, a) {
      const id = checkId(a.listingId, 'App'), l = (await catalog(store)).find(x => x.id === id), all = await installs(store)
      if (!l) throw new GenesisError('not-found', 'That app is not in the catalog any more.')
      const def = f.checkApp(l.def), agreed = list(a.permissions, 'Permissions', 10)
      if (a.digest !== l.digest || canonical([...agreed].sort()) !== canonical([...def.permissions].sort())) throw new GenesisError('conflict', 'This app changed after you looked at it. Look at what it asks for again.')
      const was = all.find(x => x.listingId === l.id)
      if (!was && all.length >= f.APP_LIMITS.installs) throw new GenesisError('invalid', `A workspace can have ${f.APP_LIMITS.installs} apps installed. Remove one first.`)
      const kinds = new Map(f.itemsOf(def).map(i => [i.id, i.kind]))
      const now: f.InstalledApp = {
        id: was?.id ?? env.id('inst'), listingId: l.id, release: l.release, def, digest: l.digest, publisher: l.publisher, granted: [...def.permissions], installedAt: env.now(),
        version: (was?.version ?? 0) + 1, past: was?.past ?? [],
        // An update keeps what was filled in, except for items the new release no longer has.
        run: was ? { ...was.run, ticks: was.run.ticks.filter(t => kinds.get(t) === 'check' || (t.startsWith('task_') && def.permissions.includes('tasks.read'))), answers: Object.fromEntries(Object.entries(was.run.answers).filter(([i]) => kinds.get(i) === 'text')) } : f.newRun(env.id('fill'), env.now()),
      }
      await store.setMeta('apps', was ? all.map(x => (x === was ? now : x)) : [...all, now])
      await access.log(workspaceId, who.name, `${was ? 'Updated' : 'Installed'} ${def.name}, release ${l.release}`)
      return { installId: now.id }
    },
    async 'apps.remove'({ store, who, workspaceId }, a) {
      const id = checkId(a.installId, 'App'), all = await installs(store), app = all.find(x => x.id === id)
      if (!app) throw new GenesisError('not-found', 'That app is not installed here.')
      await store.setMeta('apps', all.filter(x => x !== app))
      await access.log(workspaceId, who.name, `Removed ${app.def.name} and what was filled in`)
      return null
    },
    async 'apps.save'({ store }, a) { return { version: (await edit(store, a, x => ({ ...x, run: { ...x.run, ...f.readRun(x, a.ticks, a.answers) } }))).version } },
    async 'apps.finish'({ store }, a) {
      await edit(store, a, x => {
        if (!x.run.ticks.length && !Object.keys(x.run.answers).length) throw new GenesisError('invalid', 'Nothing is filled in yet.')
        return { ...x, past: [...x.past, { ...x.run, finishedAt: env.now() }].slice(-f.APP_LIMITS.past), run: f.newRun(env.id('fill'), env.now()) }
      })
      return null
    },
    async 'apps.send'({ store, me }, a) {
      const id = checkId(a.installId, 'App'), app = (await installs(store)).find(x => x.id === id)
      if (!app) throw new GenesisError('not-found', 'That app is not installed here.')
      // The person's own right was checked before this point. This is the right they gave the app.
      if (!app.granted.includes('tasks.add') || !app.def.addTasks) throw new GenesisError('denied', 'This app was not allowed to add tasks.')
      const state = await open(store, checkId(a.projectId, 'Project'))
      const left = f.itemsOf(app.def).filter(i => i.kind === 'check' && !app.run.ticks.includes(i.id) && !app.run.sent.includes(i.id))
      if (!left.length) throw new GenesisError('invalid', 'There is nothing left to add. Each step is added once.')
      // Marked first: if the second step fails, a step can be missing, which shows, rather than doubled.
      await edit(store, a, x => ({ ...x, run: { ...x.run, sent: [...x.run.sent, ...left.map(i => i.id)] } }))
      try { await change(store, state, me, async c => { for (const i of left) await k.addTask(c, text(i.text, 'The task').slice(0, 200), app.def.name) }) } catch (e) {
        await edit(store, { ...a, version: (a.version as number) + 1 }, x => ({ ...x, run: { ...x.run, sent: app.run.sent } }))
        throw e
      }
      return { added: left.length }
    },
  }
}
