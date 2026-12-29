import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { PERMISSION_MEANS, type AppPermission } from '@genesis/forge'
import type { AppCard, AppName, CatalogEntry, OpenApp } from '@genesis/host'
import type { Shell } from '../app.tsx'
import { Back, Dialog, Icon } from '../parts.tsx'
import { AppView, PastRun, type Filled } from './appview.tsx'

const maker = (name: string) => (name === 'You' || !name ? 'you' : name)

/** Apps that do not fit in the dock on a phone. */
export const LAUNCH: { app: AppName; name: string; about: string }[] = [
  { app: 'forge', name: 'FORGE', about: 'Make your own checklist app' },
  { app: 'cosmos', name: 'Cosmos', about: 'A small town to experiment with' },
  { app: 'copies', name: 'Copies', about: 'Save or restore a project' },
  { app: 'workspace', name: 'Workspace', about: 'People, backups and settings' },
]

export function Apps({ shell }: { shell: Shell }) {
  const { client, workspace: w, fail, capsule, go, canWrite, act } = shell
  const [mine, setMine] = useState<AppCard[] | null>(null)
  const [catalog, setCatalog] = useState<CatalogEntry[]>([])
  const [asking, setAsking] = useState<CatalogEntry | null>(null)
  const load = useCallback(async () => {
    try { const [a, c] = await Promise.all([client.ask(w.id, 'apps.list', {}), client.ask(w.id, 'catalog.list', {})]); setMine(a); setCatalog(c) } catch (e) { fail(e) }
  }, [client, w.id, fail])
  useEffect(() => { void load() }, [load, capsule.installId, shell.cards])
  if (capsule.installId) return <Runner key={capsule.installId} shell={shell} installId={capsule.installId} />
  return (
    <section class="apps">
      <h1>Apps</h1>
      <ul class="launch" aria-label="More of Genesis">{LAUNCH.map(l => <li key={l.app}><button type="button" onClick={() => go({ app: l.app })}><Icon name={l.app} /><span><b>{l.name}</b> <span class="quiet">{l.about}</span></span></button></li>)}</ul>
      <div>
        <h2>Installed</h2>
        {mine?.length === 0 && <p class="quiet">Nothing is installed yet. Choose an app from the catalog below.</p>}
        <ul class="rows tiles">{mine?.map(a => <li key={a.id}><Icon name="sheet" /><span>{a.name} <span class="quiet">{a.about}</span></span><button type="button" aria-label={`Open ${a.name}`} onClick={() => go({ installId: a.id })}>Open</button></li>)}</ul>
      </div>
      <div>
        <div class="heading"><h2>Catalog</h2>{canWrite && <button type="button" onClick={() => go({ app: 'forge' })}>Make an app in FORGE</button>}</div>
        <p class="quiet">This catalog belongs to “{w.name}”. Apps in it are not shared with anyone outside.</p>
        <ul class="rows tiles">{catalog.map(l => {
          const old = l.installed && l.installed.release < l.release
          return <li key={l.id}><Icon name="sheet" /><span>{l.def.name} <span class="quiet">{l.bundled ? 'Comes with Genesis' : `By ${maker(l.publisher)}, release ${l.release}`}</span></span>
            {l.installed && !old ? <span class="quiet">Installed</span> : canWrite && <button type="button" aria-label={`${old ? 'Update' : 'Install'} ${l.def.name}`} onClick={() => setAsking(l)}>{old ? 'Update' : 'Install'}</button>}
            {!l.bundled && canWrite && <button type="button" class="icon-button" aria-label={`Take ${l.def.name} out of the catalog`} title="Take out of the catalog" onClick={async () => { await act('catalog.remove', { listingId: l.id }, `${l.def.name} is out of the catalog. Where it is installed, it stays.`); void load() }}><Icon name="close" /></button>}</li>
        })}</ul>
      </div>
      {asking && <Permit entry={asking} shell={shell} onClose={() => setAsking(null)} onDone={id => { setAsking(null); go({ installId: id }) }} />}
    </section>
  )
}

/** Shows what an app may do before anything is installed. */
function Permit({ entry: l, shell, onClose, onDone }: { entry: CatalogEntry; shell: Shell; onClose(): void; onDone(id: string): void }) {
  const update = l.installed !== null, had = new Set(l.installed?.granted)
  const gone = [...had].filter(p => !l.def.permissions.includes(p))
  const Row = ({ p }: { p: AppPermission }) => <li><Icon name="check" /><span>{PERMISSION_MEANS[p]}{update && !had.has(p) && <b> (new)</b>}</span></li>
  return (
    <Dialog title={`${update ? 'Update' : 'Install'} ${l.def.name}`} onClose={onClose}>
      <h2>{update ? 'Update' : 'Install'} {l.def.name}</h2>
      {l.def.about && <p>{l.def.about}</p>}
      <p class="quiet">{l.bundled ? 'Comes with Genesis.' : `Made by ${maker(l.publisher)}.`} Release {l.release}.</p>
      <h3>{l.def.permissions.length ? 'This app may' : 'This app asks for nothing'}</h3>
      {l.def.permissions.length > 0 && <ul class="grants">{l.def.permissions.map(p => <Row key={p} p={p} />)}</ul>}
      {gone.length > 0 && <p class="quiet">It no longer needs to: {gone.map(p => PERMISSION_MEANS[p].toLowerCase()).join('; ')}.</p>}
      <p class="quiet">It keeps what you fill in inside this workspace. It cannot use the internet, read files, or see anything else in Genesis.</p>
      <p class="actions"><button type="button" class="primary" disabled={shell.busy || shell.offline} onClick={async () => { const r = await shell.act('apps.install', { listingId: l.id, digest: l.digest, permissions: l.def.permissions }, `${l.def.name} is ${update ? 'updated' : 'installed'}.`); if (r) onDone(r.installId); else onClose() }}>{l.def.permissions.length ? 'Allow and ' : ''}{update ? 'update' : l.def.permissions.length ? 'install' : 'Install'}</button><button type="button" onClick={onClose}>Not now</button></p>
    </Dialog>
  )
}

function Runner({ shell, installId }: { shell: Shell; installId: string }) {
  const { client, workspace: w, fail, go, canWrite, offline, say } = shell
  const projectId = shell.project?.id ?? null
  const [open, setOpen] = useState<OpenApp | null>(null)
  const [leaving, setLeaving] = useState(false)
  const removed = useRef(false)
  const live = useRef<{ version: number; waiting: Filled | null; timer?: ReturnType<typeof setTimeout>; line: Promise<unknown> }>({ version: 0, waiting: null, line: Promise.resolve() })

  const load = useCallback(async () => {
    if (removed.current) return
    try { const o = await client.ask(w.id, 'apps.open', { installId, projectId }); live.current.version = o.app.version; live.current.waiting = null; setOpen(o) } catch (e) { fail(e); if ((e as { code?: string }).code === 'not-found') go({ installId: null }) }
  }, [client, w.id, installId, projectId, fail, go])
  /** Saves what is waiting. Saves go one after another, so each knows the version it follows. */
  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(live.current.timer)
    const now = live.current.line.then(async () => {
      const l = live.current, f = l.waiting
      if (!f) return true
      l.waiting = null
      try { l.version = (await client.ask(w.id, 'apps.save', { installId, version: l.version, ticks: f.ticks, answers: f.answers })).version; return true } catch (e) {
        fail(e)
        // Offline: keep it and try again when the page reconnects. Changed elsewhere: show the newer version.
        if ((e as { code?: string }).code === 'offline') l.waiting ??= f; else await load()
        return false
      }
    })
    live.current.line = now
    return now
  }, [client, w.id, installId, fail, load])
  useEffect(() => { if (!offline) void flush().then(ok => { if (ok) void load() }) }, [flush, load, offline, shell.project])
  useEffect(() => () => { void flush() }, [flush])

  if (!open) return <p class="quiet" aria-busy="true">Opening the app…</p>
  const { app, tasks } = open, needsProject = app.granted.length > 0
  const change = (f: Filled) => {
    setOpen(o => o && { ...o, app: { ...o.app, run: { ...o.app.run, ...f } } })
    live.current.waiting = f
    clearTimeout(live.current.timer)
    live.current.timer = setTimeout(() => void flush(), 400)
  }
  const then = async (name: 'apps.finish' | 'apps.send') => {
    if (!await flush()) return
    if (name === 'apps.finish') await shell.act(name, { installId, version: live.current.version }, 'Finished and kept below. A fresh list is ready.')
    else { const r = await shell.act(name, { installId, version: live.current.version, projectId: projectId! }); if (r) say(`${r.added === 1 ? 'One task' : `${r.added} tasks`} added to “${shell.project!.title}”.`) }
    await load()
  }
  return (
    <section class="apps">
      <Back to="All apps" title={app.def.name} onClick={() => go({ installId: null })} />
      {needsProject && shell.cards.length > 0 && <label class="field narrow">Project
        <select value={projectId ?? ''} onChange={e => go({ projectId: e.currentTarget.value || null, taskId: null })}><option value="" disabled>Choose a project</option>{shell.cards.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>}
      <AppView def={app.def} run={app.run} tasks={tasks} disabled={!canWrite} onChange={change} onSend={projectId && !shell.busy ? () => void then('apps.send') : undefined} {...(!projectId && { cannotSend: 'Choose a project first.' })} />
      {canWrite && <p class="actions"><button type="button" class="primary" disabled={shell.busy || offline || (!app.run.ticks.length && !Object.values(app.run.answers).some(Boolean))} onClick={() => void then('apps.finish')}>Finish and start fresh</button></p>}
      {app.past.length > 0 && <details class="more"><summary>Finished before ({app.past.length})</summary><ul class="history">{[...app.past].reverse().map(r => <PastRun key={r.id} def={app.def} run={r} />)}</ul></details>}
      <details class="more"><summary>About this app</summary>
        <p class="quiet">{app.publisher === 'Genesis' && app.listingId.startsWith('list_genesis') ? 'Comes with Genesis' : `Made by ${maker(app.publisher)}`}, release {app.release}.</p>
        {app.granted.length ? <><p>You allowed it to:</p><ul class="grants">{app.granted.map(p => <li key={p}><Icon name="check" /><span>{PERMISSION_MEANS[p]}</span></li>)}</ul></> : <p>It asked for nothing.</p>}
        {canWrite && <button type="button" class="danger" onClick={() => setLeaving(true)}>Remove this app</button>}
      </details>
      {leaving && <Dialog title={`Remove ${app.def.name}`} onClose={() => setLeaving(false)}>
        <h2>Remove {app.def.name}?</h2>
        <p>This deletes what was filled in{app.past.length > 0 && ', including finished lists'}. Tasks it added stay on the board. You can install it again while it is in the catalog.</p>
        <p class="actions"><button type="button" class="danger" onClick={async () => { live.current.waiting = null; clearTimeout(live.current.timer); removed.current = true; if (await shell.act('apps.remove', { installId }, `${app.def.name} is removed.`) !== undefined) go({ installId: null }); else removed.current = false }}>Remove app</button><button type="button" onClick={() => setLeaving(false)}>Keep it</button></p>
      </Dialog>}
    </section>
  )
}
