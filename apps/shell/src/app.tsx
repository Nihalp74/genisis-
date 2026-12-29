import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { GenesisError } from '@genesis/contracts'
import { APPS, EMPTY_CAPSULE, type AppName, type CallName, type Calls, type Capsule, type ProjectCard, type ProjectView, type Workspace } from '@genesis/host'
import { allows } from '@genesis/identity'
import type { AuthStatus, Client } from './client.ts'
import { Icon, Beads } from './parts.tsx'
import { Home } from './views/home.tsx'
import { Collect } from './views/collect.tsx'
import { Hero } from './views/hero.tsx'
import { Board } from './views/board.tsx'
import { Atlas } from './views/atlas.tsx'
import { Copies } from './views/copies.tsx'
import { SignIn } from './views/signin.tsx'
import { Apps, LAUNCH } from './views/apps.tsx'
import { Forge } from './views/forge.tsx'
import { Cosmos } from './views/cosmos.tsx'
import { WorkspaceView } from './views/workspace.tsx'

import { Divider, PaneBar, usePhone, useWide } from './panes.tsx'

export interface Shell {
  client: Client; workspace: Workspace; workspaces: Workspace[]
  /** The signed-in name. Empty in the browser edition. */
  me: string
  canWrite: boolean; canExport: boolean
  cards: ProjectCard[]; project: ProjectView | null
  capsule: Capsule; go(patch: Partial<Capsule> | ((now: Capsule) => Partial<Capsule>)): void
  /** Runs an operation, then refreshes. Returns undefined when it failed; the person has then been told why. */
  act<N extends CallName>(name: N, args: Calls[N][0], done?: string): Promise<Calls[N][1] | undefined>
  say(text: string, bad?: boolean): void
  fail(e: unknown): void
  switchTo(id: string): Promise<void>
  /** Reads the list of workspaces and rights again. */
  reload(): Promise<void>
  /** Runs an operation after which this workspace is gone for this person, then opens another. */
  actAndLeave<N extends CallName>(name: N, args: Calls[N][0]): Promise<boolean>
  signOut(): Promise<void>
  busy: boolean; offline: boolean
  /** Two apps are on screen, so what one shows can be seen from the other. */
  split: boolean
}

const DOCK: { app: AppName; name: string }[] = [
  { app: 'home', name: 'Home' }, { app: 'hero', name: 'HERO' }, { app: 'board', name: 'Board' }, { app: 'atlas', name: 'Atlas' }, { app: 'apps', name: 'Apps' }, { app: 'forge', name: 'FORGE' }, { app: 'cosmos', name: 'Cosmos' }, { app: 'copies', name: 'Copies' }, { app: 'workspace', name: 'Workspace' },
]
/** On a phone these open from Apps. */
const MORE = new Set(LAUNCH.map(l => l.app))
const NAMES = Object.fromEntries([...DOCK.map(d => [d.app, d.name]), ['collect', 'Collect']]) as Record<AppName, string>
const SCOPED: (AppName | null)[] = ['hero', 'board', 'atlas']
const fromHash = (): AppName | null => { const h = location.hash.slice(1) as AppName; return APPS.includes(h) ? h : null }
const REMEMBER = 'genesis.profile' // the key 0.1.0 used, kept so an update opens the same workspace
const remembered = () => { try { return localStorage.getItem(REMEMBER) } catch { return null } }
const remember = (id: string) => { try { localStorage.setItem(REMEMBER, id) } catch { /* the first profile opens next time */ } }

export function App({ client }: { client: Client }) {
  const [profiles, setProfiles] = useState<Workspace[]>([])
  const [profile, setProfile] = useState<Workspace | null>(null)
  const [cards, setCards] = useState<ProjectCard[]>([])
  const [project, setProject] = useState<ProjectView | null>(null)
  const [capsule, setCapsule] = useState<Capsule>(EMPTY_CAPSULE)
  const [notice, setNotice] = useState<{ text: string; bad: boolean } | null>(null)
  const [offline, setOffline] = useState(false)
  const [busy, setBusy] = useState(false)
  const [account, setAccount] = useState<AuthStatus | null>(client.auth ? null : { state: 'signed-in' })
  const wide = useWide(), phone = usePhone()
  const [fatal, setFatal] = useState('')
  const live = useRef({ profile, capsule, unsaved: false })
  live.current.profile = profile
  const lost = useRef(async () => {})
  const noticeTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const noticed = useRef(0)
  const saveTimer = useRef<ReturnType<typeof setTimeout>>(undefined)

  const say = useCallback((text: string, bad = false) => {
    clearTimeout(noticeTimer.current)
    setNotice({ text, bad })
    noticed.current = Date.now()
    noticeTimer.current = setTimeout(() => setNotice(null), bad ? 9000 : 4500)
  }, [])

  const flush = useCallback(async () => {
    clearTimeout(saveTimer.current)
    const { profile: p, capsule: c, unsaved } = live.current
    if (!p || !unsaved) return
    live.current.unsaved = false
    try { await client.ask(p.id, 'capsule.save', c) } catch { live.current.unsaved = true }
  }, [client])

  const go = useCallback((ask: Partial<Capsule> | ((now: Capsule) => Partial<Capsule>)) => {
    const patch = typeof ask === 'function' ? ask(live.current.capsule) : ask
    const c = { ...live.current.capsule, ...patch }
    // Choosing the app that is already open next to this one trades their places.
    if (c.beside === c.app) c.beside = patch.beside === undefined ? live.current.capsule.app : null
    if (c.beside === c.app) c.beside = null
    live.current.capsule = c
    live.current.unsaved = true
    setCapsule(c)
    if (patch.app && fromHash() !== patch.app) location.hash = patch.app
    if (patch.app) {
      scrollTo(0, 0)
      // A message about the last screen does not follow to the next, unless it is about the step that led here.
      if (Date.now() - noticed.current > 1000) setNotice(n => (n?.bad ? n : null))
    }
    clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(() => void flush(), 200)
  }, [flush])

  /** Reads everything on screen again. */
  const refresh = useCallback(async (p: Workspace, projectId: string | null) => {
    const list = await client.ask(p.id, 'projects.list', {})
    const open = projectId && list.some(c => c.id === projectId) ? await client.ask(p.id, 'project.open', { projectId }) : null
    if (live.current.profile && live.current.profile.id !== p.id) return
    setCards(list)
    setProject(open)
  }, [client])

  const enter = useCallback(async (p: Workspace, at: AppName | null) => {
    const saved = await client.ask(p.id, 'capsule.get', {})
    const c = { ...saved, app: at ?? saved.app, beside: at && at === saved.beside ? saved.app : saved.beside }
    live.current.profile = p
    live.current.capsule = c
    live.current.unsaved = false
    await refresh(p, c.projectId)
    remember(p.id)
    setProfile(p)
    setCapsule(c)
    if (fromHash() !== c.app) location.hash = c.app
  }, [client, refresh])

  const start = useCallback(async () => {
    if (client.auth) {
      const { status } = await client.auth('status')
      setAccount(status)
      setOffline(false)
      if (status.state !== 'signed-in') return
    }
    const all = await client.ask('', 'workspaces.list', {})
    setProfiles(all)
    await enter(all.find(p => p.id === remembered()) ?? all[0]!, fromHash())
    setOffline(false)
  }, [client, enter])

  const fail = useCallback((e: unknown) => {
    if (e instanceof GenesisError && e.code === 'offline') { setOffline(true); return }
    if (e instanceof GenesisError && e.code === 'signed-out') { setAccount({ state: 'signed-out' }); return }
    if (!live.current.profile) { setFatal(e instanceof Error ? e.message : 'Genesis could not open.'); return }
    say(e instanceof Error ? e.message : 'That did not work.', true)
    // This workspace may be gone, or the person's place in it. Look again and open one they still have.
    if (e instanceof GenesisError && (e.code === 'denied' || e.code === 'not-found')) void lost.current()
  }, [say])

  useEffect(() => { start().catch(fail) }, [start, fail])

  // Look again after a gap: another window may have changed the project.
  useEffect(() => {
    const look = () => {
      if (document.visibilityState === 'hidden') { void flush(); return }
      const { profile: p, capsule: c } = live.current
      if (p) refresh(p, c.projectId).catch(fail)
    }
    const hash = () => { const a = fromHash(); if (a && a !== live.current.capsule.app) go({ app: a }) }
    document.addEventListener('visibilitychange', look)
    addEventListener('focus', look)
    addEventListener('hashchange', hash)
    return () => { document.removeEventListener('visibilitychange', look); removeEventListener('focus', look); removeEventListener('hashchange', hash) }
  }, [flush, refresh, fail, go])

  // Keep trying while the server is away. What the person typed stays on screen.
  useEffect(() => {
    if (!offline) return
    const t = setInterval(() => {
      const { profile: p, capsule: c } = live.current
      const again = p ? refresh(p, c.projectId).then(flush) : start()
      again.then(() => { setOffline(false); say('Reconnected. Everything is where you left it.') }).catch(() => {})
    }, 1500)
    return () => clearInterval(t)
  }, [offline, refresh, flush, start, say])

  const act = useCallback(async <N extends CallName>(name: N, args: Calls[N][0], done?: string): Promise<Calls[N][1] | undefined> => {
    const p = live.current.profile
    if (!p) return undefined
    setBusy(true)
    try {
      const r = await client.ask(p.id, name, args)
      await refresh(p, live.current.capsule.projectId)
      if (done) say(done)
      return r
    } catch (e) {
      fail(e)
      if (e instanceof GenesisError && (e.code === 'conflict' || e.code === 'not-found')) await refresh(p, live.current.capsule.projectId).catch(() => {})
      return undefined
    } finally { setBusy(false) }
  }, [client, refresh, say, fail])

  // Opening a project is a view change, so it loads without waiting for an operation.
  const wanted = capsule.projectId
  useEffect(() => { if (profile && wanted && project?.id !== wanted) refresh(profile, wanted).catch(fail) }, [wanted, profile, project?.id, refresh, fail])

  const switchTo = useCallback(async (id: string) => {
    try {
      await flush()
      const all = await client.ask('', 'workspaces.list', {})
      setProfiles(all)
      const p = all.find(x => x.id === id)
      if (!p) return
      live.current.profile = p
      await enter(p, live.current.capsule.app)
      say(`Now in “${p.name}”.`)
    } catch (e) { fail(e) }
  }, [client, enter, flush, say, fail])

  const reload = useCallback(async () => {
    try {
      const all = await client.ask('', 'workspaces.list', {})
      setProfiles(all)
      const same = all.find(x => x.id === live.current.profile?.id)
      if (same) setProfile(same)
      else { live.current.profile = null; live.current.unsaved = false; await enter(all[0]!, live.current.capsule.app) }
    } catch (e) { fail(e) }
  }, [client, enter, fail])
  lost.current = async () => {
    const all = await client.ask('', 'workspaces.list', {}).catch(() => null)
    const now = live.current.profile, still = all?.find(x => x.id === now?.id)
    if (all && now && (!still || still.role !== now.role || still.canExport !== now.canExport)) await reload()
  }
  const actAndLeave = useCallback(async <N extends CallName>(name: N, args: Calls[N][0]) => {
    const p = live.current.profile
    if (!p) return false
    clearTimeout(saveTimer.current)
    live.current.unsaved = false
    try { await client.ask(p.id, name, args) } catch (e) { fail(e); return false }
    await reload()
    return true
  }, [client, reload, fail])
  const signOut = useCallback(async () => {
    try {
      await flush()
      await client.auth!('sign-out')
      // A full reload leaves nothing of this person's work in memory.
      location.reload()
    } catch (e) { fail(e) }
  }, [client, flush, fail])
  const signedIn = (s: AuthStatus) => {
    // Whoever signs in now may be someone else, so nothing of the last person stays on screen.
    live.current.profile = null
    live.current.unsaved = false
    setProfile(null); setProject(null); setCards([])
    setAccount(s)
    start().catch(fail)
  }

  const shell = useMemo<Shell | null>(() => profile && { client, workspace: profile, workspaces: profiles, me: account?.name ?? '', canWrite: allows(profile, 'write'), canExport: allows(profile, 'export'), fail, reload, actAndLeave, signOut, cards, project: project?.id === wanted ? project : null, capsule, go, act, say, switchTo, busy, offline, split: wide && capsule.beside !== null },
    [wide, client, profile, profiles, account, fail, reload, actAndLeave, signOut, cards, project, wanted, capsule, go, act, say, switchTo, busy, offline])

  if (fatal) return <main class="fail"><h1>Genesis could not open</h1><p>{fatal}</p></main>
  if (account && account.state !== 'signed-in' && !offline) return <SignIn key={account.state} client={client} first={account.state === 'setup'} onDone={signedIn} />
  if (!shell) return <main class="fail" aria-busy="true"><h1>{offline ? 'Genesis is not running' : 'Opening Genesis'}</h1>{offline && <p>Start Genesis again on this computer. This page will continue by itself.</p>}</main>

  const { app, beside } = capsule
  const second = shell.split ? beside : null
  const dock = phone ? DOCK.filter(d => !MORE.has(d.app)) : DOCK
  const owner = (a: AppName) => a === 'collect' ? 'home' : phone && MORE.has(a) ? 'apps' : a
  const at = dock.findIndex(d => d.app === owner(app))
  const scoped = SCOPED.includes(app) || SCOPED.includes(second)
  const view = (which: AppName, s: Shell) => SCOPED.includes(which) && !wanted ? <NoProject shell={s} /> : SCOPED.includes(which) && !s.project ? <p class="quiet" aria-busy="true">Opening the project…</p>
    : which === 'home' ? <Home shell={s} /> : which === 'collect' ? <Collect shell={s} />
      : which === 'hero' ? <Hero key={`${profile!.id}${wanted}`} shell={s} /> : which === 'board' ? <Board shell={s} />
        : which === 'atlas' ? <Atlas shell={s} /> : which === 'apps' ? <Apps key={profile!.id} shell={s} /> : which === 'forge' ? <Forge key={profile!.id} shell={s} /> : which === 'cosmos' ? <Cosmos key={profile!.id} shell={s} /> : which === 'copies' ? <Copies key={profile!.id} shell={s} /> : <WorkspaceView key={profile!.id} shell={s} />
  /** Inside a pane, opening an app replaces that pane, unless the other pane already shows it. */
  const inPane = (mine: 'app' | 'beside'): Shell => ({ ...shell, go: ask => go(now => {
    const { app: to, ...rest } = typeof ask === 'function' ? ask(now) : ask
    return to && to !== now.app && to !== now.beside ? { ...rest, [mine]: to } : rest
  }) })
  const swap = () => go(now => ({ app: now.beside!, beside: now.app, split: 100 - now.split }))
  return (
    <div class={`shell${second ? ' split' : ''}`}>
      <a class="skip" href="#content" onClick={e => { e.preventDefault(); document.getElementById('content')?.focus() }}>Skip to content</a>
      <nav class="dock" aria-label="Apps">
        <p class="brand" aria-hidden="true"><b>Genesis</b><span>{profile!.name}</span></p>
        <span class="marker" aria-hidden="true" style={{ '--at': at, '--of': dock.length }} />
        {dock.map(d => (
          <button key={d.app} type="button" title={phone ? undefined : d.name} aria-current={[app, second].some(a => a !== null && owner(a) === d.app) ? 'page' : undefined} onClick={() => go({ app: d.app, ...(d.app === app && { installId: null, draftId: null, worldId: null }) })}>
            <Icon name={d.app} /><span>{d.name}</span>
          </button>
        ))}
      </nav>
      <main id="content" tabIndex={-1} data-app={app}>
        {offline && <p class="banner" role="alert"><strong>Genesis stopped.</strong> Start it again on this computer. What you typed is still here, and this page will reconnect by itself.</p>}
        {(wide || scoped) && cards.length > 0 && (
          <header class="context">
            {scoped && cards.length > 0 && <label class="picker"><span class="sr">Project</span>
              <select title={shell.project?.title} value={wanted ?? ''} onChange={e => go({ projectId: e.currentTarget.value || null, taskId: null })}>
                <option value="" disabled>Choose a project</option>
                {cards.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}
              </select><Icon name="down" />
            </label>}
            {scoped && shell.project && <Beads progress={shell.project.progress} />}
            {wide && cards.length > 0 && <label class="beside">Open beside
              <select value={beside ?? ''} onChange={e => go({ beside: (e.currentTarget.value || null) as AppName | null })}>
                <option value="">One app only</option>
                {DOCK.filter(d => d.app !== app).map(d => <option key={d.app} value={d.app}>{d.name}</option>)}
                {beside === 'collect' && <option value="collect">Collect</option>}
              </select>
            </label>}
          </header>
        )}
        <div class="panes" style={second ? { gridTemplateColumns: `minmax(0, ${capsule.split}fr) 16px minmax(0, ${100 - capsule.split}fr)` } : undefined}>
          <div class="pane" key={app} role={second ? 'region' : undefined} aria-label={second ? NAMES[app] : undefined}>
            {second && <PaneBar name={NAMES[app]} side="right" onMove={swap} onClose={() => go({ app: second, beside: null })} />}
            {view(app, second ? inPane('app') : shell)}
          </div>
          {second && <Divider split={capsule.split} onChange={split => go({ split })} />}
          {second && <div class="pane" key={second} role="region" aria-label={NAMES[second]}>
            <PaneBar name={NAMES[second]} side="left" onMove={swap} onClose={() => go({ beside: null })} />
            {view(second, inPane('beside'))}
          </div>}
        </div>
        <footer class="foot">Genesis {client.version}, workspace “{profile!.name}”.{!shell.canWrite && ' You can read here but not change anything.'} {client.edition === 'server' ? 'Your work is stored on this computer.' : 'Your work is stored in this browser only.'}</footer>
      </main>
      <div class="notices" role="status">{notice && <p class={notice.bad ? 'notice bad' : 'notice'}>{notice.text}<button type="button" aria-label="Dismiss" onClick={() => setNotice(null)}><Icon name="close" /></button></p>}</div>
    </div>
  )
}

function NoProject({ shell }: { shell: Shell }) {
  const none = shell.cards.length === 0
  return (
    <section class="empty">
      <Icon name="atlas" />
      <h1>{none ? 'No project yet' : 'Choose a project'}</h1>
      <p>{none ? 'A project begins with a conversation. Collect one and it will show up here.' : 'Pick one from the list above to continue.'}</p>
      {none && <button type="button" class="primary" onClick={() => shell.go({ app: 'collect' })}>Collect a conversation</button>}
    </section>
  )
}
