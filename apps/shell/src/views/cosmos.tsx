import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { ASSUMPTIONS, DAY, MODEL, RESIDENTS, SPEEDS, USUAL_CLOSE, dayOf, measure, replayTo, step as live1, type Experiment, type Measures, type ReplayResult, type Town, type World } from '@genesis/cosmos'
import type { CallName, Calls, WorldCard } from '@genesis/host'
import type { Shell } from '../app.tsx'
import { Dialog, count, when } from '../parts.tsx'
import { Scene } from './scene.tsx'

const clock = (step: number) => { const s = step % DAY; return `${String(Math.floor(s / 4)).padStart(2, '0')}:${String(s % 4 * 15).padStart(2, '0')}` }
const WEEKDAY = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const moment = (step: number) => `Day ${dayOf(step)}, ${WEEKDAY[(dayOf(step) - 1) % 7]}, ${clock(step)}`
const lived = (step: number) => { const d = Math.floor(step / DAY), h = step % DAY / 4; return d ? `${count(d, 'day')}${h >= 1 ? ` and ${count(Math.floor(h), 'hour')}` : ''}` : h >= 1 ? count(Math.floor(h), 'hour') : 'less than an hour' }

export function Cosmos({ shell }: { shell: Shell }) {
  const { client, workspace: w, fail, capsule, go, act, busy, offline, canWrite } = shell
  const [list, setList] = useState<{ worlds: WorldCard[]; experiments: Experiment[] } | null>(null)
  const [name, setName] = useState('')
  const load = useCallback(() => { client.ask(w.id, 'cosmos.list', {}).then(setList, fail) }, [client, w.id, fail])
  useEffect(load, [load, capsule.worldId])
  if (capsule.worldId) return <WorldView key={capsule.worldId} shell={shell} worldId={capsule.worldId} />
  const off = busy || offline
  return (
    <section class="apps">
      <h1>Cosmos</h1>
      <p class="lead">A small invented town with twelve people. Let it live, branch it, change one thing, and see what follows.</p>
      {canWrite && <form class="add" onSubmit={async e => { e.preventDefault(); const x = await act('cosmos.create', { name: name.trim() || `Town ${(list?.worlds.length ?? 0) + 1}`, seed: 1 + Math.floor(Math.random() * 999_998) }); if (x) go({ worldId: x.id }) }}>
        <input value={name} maxLength={60} aria-label="Name of the new town" placeholder="Name the town" onInput={e => setName(e.currentTarget.value)} /><button class="primary" disabled={off}>Start a town</button>
      </form>}
      {!!list?.worlds.length && <div><h2>Towns</h2><ul class="rows">{list.worlds.map(t => <li key={t.id}><span>{t.name} <span class="quiet">{moment(t.step)}{t.playing && ', running'}{t.parent && `, branched from ${t.parent.name}`}</span></span><button type="button" aria-label={`Open ${t.name}`} onClick={() => go({ worldId: t.id })}>Open</button></li>)}</ul></div>}
      <Lab shell={shell} experiments={list?.experiments ?? []} again={load} />
    </section>
  )
}

/* ---------- One town ---------- */

function WorldView({ shell, worldId }: { shell: Shell; worldId: string }) {
  const { client, workspace, fail, go, canWrite, offline, say } = shell
  const [w, setW] = useState<World | null>(null)
  const [town, setTown] = useState<Town | null>(null)
  const [away, setAway] = useState<{ steps: number; skipped: number } | null>(null)
  const [look, setLook] = useState<number | null>(null)
  const [checked, setChecked] = useState<ReplayResult | null>(null)
  const [asking, setAsking] = useState<'branch' | 'delete' | null>(null)
  const [branchName, setBranchName] = useState('')
  const [working, setWorking] = useState(false)
  /** ahead counts steps shown here that are not stored yet. */
  const live = useRef<{ w: World | null; town: Town | null; ahead: number; line: Promise<unknown> }>({ w: null, town: null, ahead: 0, line: Promise.resolve() })

  const take = useCallback((x: World) => { live.current.w = x; live.current.town = x.town; live.current.ahead = 0; setW(x); setTown(x.town); setChecked(null) }, [])
  const load = useCallback(async () => {
    try {
      let x = await client.ask(workspace.id, 'cosmos.open', { worldId })
      if (x.playing && canWrite) { const c = await client.ask(workspace.id, 'cosmos.catchUp', { worldId }); x = c.world; if (c.steps > 8 * x.playing!.speed || c.skipped) setAway(c) }
      take(x)
    } catch (e) { fail(e); if ((e as { code?: string }).code === 'not-found') go({ worldId: null }) }
  }, [client, workspace.id, worldId, canWrite, take, fail, go])
  useEffect(() => { if (!offline) void load() }, [load, offline])

  /** Stores the steps lived on screen. The service lives them again itself, so the screen cannot make up a result. */
  const store = useCallback(async () => {
    const l = live.current, steps = l.ahead
    if (!l.w || !steps) return
    l.ahead = 0
    const x = await client.ask(workspace.id, 'cosmos.run', { worldId, version: l.w.version, steps })
    l.w = x
    setW(x)
    if (!l.ahead) { l.town = x.town; setTown(x.town) }
  }, [client, workspace.id, worldId])
  const inLine = useCallback(<T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    const p = live.current.line.then(fn).catch(async e => { fail(e); if ((e as { code?: string }).code !== 'offline') await load(); return undefined })
    live.current.line = p
    return p
  }, [fail, load])
  /** An operation that gives the town back, after what is on screen is stored. */
  const change = async <N extends 'cosmos.run' | 'cosmos.play' | 'cosmos.hours'>(name: N, args: Omit<Calls[N][0], 'worldId' | 'version'>, done?: string) => {
    setWorking(true); setLook(null)
    await inLine(async () => { await store(); take(await client.ask(workspace.id, name as CallName, { worldId, version: live.current.w!.version, ...args } as never) as World); if (done) say(done) })
    setWorking(false)
  }

  const speed = w?.playing?.speed ?? 0
  useEffect(() => {
    if (!speed || offline || !canWrite) return
    let last = performance.now(), saved = last
    const t = setInterval(() => {
      const l = live.current, now = performance.now(), n = Math.min(DAY, Math.floor((now - last) / 1000 * speed))
      if (!n || !l.town || !l.w) return
      last += n / speed * 1000
      if (now - last > 2000) last = now
      const next = structuredClone(l.town)
      for (let i = 0; i < n; i++) live1(next, l.w.seed, l.w.inputs)
      l.town = next; l.ahead += n
      setTown(next)
      if (now - saved > 3000) { saved = now; void inLine(store) }
    }, 100)
    return () => { clearInterval(t); void inLine(store) }
  }, [speed, offline, canWrite, inLine, store])

  const past = useMemo(() => (w && look !== null ? replayTo(w.seed, w.inputs, look) : null), [w, look])
  if (!w || !town) return <p class="quiet" aria-busy="true">Opening the town…</p>
  const shown = past ?? town, old = w.model !== MODEL
  const hour = [...w.inputs].reverse().find(i => i.step <= shown.step)?.hour ?? USUAL_CLOSE
  const off = working || offline || !canWrite || old
  const nextDay = DAY - town.step % DAY
  return (
    <section class="apps">
      <div class="heading"><h1>{w.name}</h1><button type="button" onClick={() => go({ worldId: null })}>All towns</button></div>
      {old && <p class="banner">This town was made with earlier rules. You can look at it, but it cannot go on.</p>}
      {away && <p class="lead" role="status">While you were away the town lived {lived(away.steps)}.{away.skipped > 0 && ` It was due ${lived(away.skipped)} more, which was skipped: a town left alone lives at most one day.`} <button type="button" class="link" onClick={() => setAway(null)}>Hide</button></p>}
      <div class="town">
        <div>
          <p class="clock">{moment(shown.step)}{look !== null && <span class="quiet"> Looking back</span>}</p>
          <Scene town={shown} closeHour={hour} />
          <label class="field">Look back<input type="range" min={0} max={town.step} value={shown.step} aria-valuetext={moment(shown.step)} disabled={!town.step} onInput={e => { const v = Number(e.currentTarget.value); setLook(v >= town.step ? null : v) }} /></label>
          {canWrite && <div class="actions">
            {speed ? <button type="button" class="primary" disabled={off} onClick={() => change('cosmos.play', { speed: null })}>Pause</button> : <button type="button" class="primary" disabled={off} onClick={() => change('cosmos.play', { speed: 4 })}>Let it run</button>}
            {speed > 0 && <span class="tabs" role="group" aria-label="Speed">{SPEEDS.map((s, i) => <button key={s} type="button" disabled={off} aria-pressed={speed === s} onClick={() => change('cosmos.play', { speed: s })}>{['Slow', 'Normal', 'Fast'][i]}</button>)}</span>}
            {!speed && <><button type="button" disabled={off} onClick={() => change('cosmos.run', { steps: nextDay })}>To the next morning</button>
              {town.step < 7 * DAY ? <button type="button" disabled={off} onClick={() => change('cosmos.run', { steps: 7 * DAY - town.step })}>To the end of day 7</button> : <button type="button" disabled={off} onClick={() => change('cosmos.run', { steps: 7 * DAY })}>Seven more days</button>}</>}
          </div>}
        </div>
        <div>
          <h2>People</h2>
          <ul class="folk">{RESIDENTS.map((r, i) => <li key={r.name}><b class={`badge ${r.job}`} aria-hidden="true">{r.name[0]}</b><span>{r.name} <span class="quiet">{r.job}</span></span><span>{shown.people[i]!.doing}{shown.people[i]!.place === 'library' && shown.people[i]!.doing === 'working' && ' at the desk'}</span></li>)}</ul>
          {canWrite && <label class="field">The library closes at
            <select value={hour} disabled={off || look !== null} onChange={e => { const h = Number(e.currentTarget.value); void change('cosmos.hours', { hour: h }, `From now on the library closes at ${h}:00.`) }}>{[14, 15, 16, 17, 18, 19, 20, 21, 22].map(h => <option key={h} value={h}>{h}:00</option>)}</select></label>}
          <p class="actions">
            {canWrite && <button type="button" disabled={off || !shown.step} onClick={() => { setBranchName(`${w.name}, branch`); setAsking('branch') }}>Branch from {look === null ? 'now' : 'here'}</button>}
            <button type="button" disabled={working || offline || old} onClick={async () => { const r = await inLine(async () => { await store(); return client.ask(workspace.id, 'cosmos.replay', { worldId }) }); if (r) setChecked(r) }}>Replay and check</button>
          </p>
          {checked && <p role="status" class={checked.matches ? undefined : 'problem'}>{checked.matches ? `Lived again from the seed, ${lived(checked.steps)} in all. It ended in exactly the same state.` : 'Lived again from the seed, the town ended differently. What is stored here was damaged or altered.'}</p>}
        </div>
      </div>
      <Days town={shown} world={w} shell={shell} />
      <details class="more"><summary>What this rests on</summary><Assumptions /><p class="quiet">Seed {w.seed}, rules version {w.model}. Changes made: {w.inputs.length ? w.inputs.map(i => `library closes at ${i.hour}:00 from ${moment(i.step).toLowerCase()}`).join('; ') : 'none'}.</p></details>
      {canWrite && <p><button type="button" class="danger" onClick={() => setAsking('delete')}>Delete this town</button></p>}
      {asking === 'branch' && <Dialog title="Branch the town" onClose={() => setAsking(null)}>
        <h2>Branch from {moment(shown.step).toLowerCase()}</h2>
        <p>The new town shares everything up to this moment. What happens in one never changes the other.</p>
        <form onSubmit={async e => { e.preventDefault(); const at = shown.step; const b = await inLine(async () => { await store(); return client.ask(workspace.id, 'cosmos.branch', { worldId, step: at, name: branchName }) }); if (b) { setAsking(null); say('Branched. You are now in the new town.'); go({ worldId: b.id }) } }}>
          <label class="field">Name of the branch<input value={branchName} maxLength={60} onInput={e => setBranchName(e.currentTarget.value)} /></label><button class="primary" disabled={off || !branchName.trim()}>Make the branch</button></form>
      </Dialog>}
      {asking === 'delete' && <Dialog title="Delete this town" onClose={() => setAsking(null)}>
        <h2>Delete {w.name}?</h2><p>There is no undo. Towns branched from it stay.</p>
        <p class="actions"><button type="button" class="danger" onClick={async () => { live.current.ahead = 0; const r = await inLine(() => client.ask(workspace.id, 'cosmos.delete', { worldId })); if (r === null) { live.current.w = null; say('Town deleted.'); go({ worldId: null }) } }}>Delete town</button><button type="button" onClick={() => setAsking(null)}>Keep it</button></p>
      </Dialog>}
    </section>
  )
}

const Assumptions = () => <ul class="plainlist">{ASSUMPTIONS.map(a => <li key={a}>{a}</li>)}</ul>

/** Finished days, and for a branch the same days in the town it came from. */
function Days({ town, world, shell }: { town: Town; world: World; shell: Shell }) {
  const [parent, setParent] = useState<World | null>(null)
  const from = world.parent
  useEffect(() => { if (from) shell.client.ask(shell.workspace.id, 'cosmos.list', {}).then(async l => { if (l.worlds.some(w => w.id === from.id)) setParent(await shell.client.ask(shell.workspace.id, 'cosmos.open', { worldId: from.id })) }).catch(() => {}) }, [from?.id, shell.client, shell.workspace.id])
  const start = from ? Math.ceil(from.step / DAY) : 0
  const theirs = parent?.town.days.slice(start, town.days.length) ?? [], n = theirs.length, mine = town.days.slice(start, start + n)
  if (!town.days.length) return <p class="quiet">The first full day will be counted at midnight.</p>
  return <>
    {n > 0 && <div><h2>Since the branch</h2>
      <Compared rows={[{ name: parent!.name, m: measure(theirs) }, { name: world.name, m: measure(mine) }]} caption={`Both towns over the same ${count(n, 'day')}, starting on day ${start + 1}.`} /></div>}
    {from && parent && n === 0 && <p class="quiet">Let both towns live a full day after the branch to compare them.</p>}
    <details class="more"><summary>Library day by day ({town.days.length})</summary>
      <div class="wide"><table><thead><tr><th>Day</th><th>Closes</th><th>Visits</th><th>Stayed away, closed</th><th>Left without help</th><th>Longest queue</th><th>Staff hours</th></tr></thead>
        <tbody>{[...town.days].reverse().slice(0, 60).map(d => <tr key={d.day}><td>{d.day}, {WEEKDAY[(d.day - 1) % 7]!.slice(0, 3)}</td><td>{d.closeHour}:00</td><td>{d.visits}</td><td>{d.missed}</td><td>{d.turnedAway}</td><td>{d.longestQueue}</td><td>{d.staffMinutes / 60}</td></tr>)}</tbody></table></div>
      {town.days.length > 60 && <p class="quiet">The 60 newest days are shown.</p>}</details>
  </>
}

const HEADS: [keyof Measures, string][] = [['visits', 'Visits'], ['averageQueue', 'Average queue'], ['longestQueue', 'Longest queue'], ['waitPerVisit', 'Waiting, minutes for each visit'], ['staffHours', 'Staff hours'], ['deskShare', 'Desk busy, percent'], ['missed', 'Stayed away, closed'], ['turnedAway', 'Left without help']]
const Compared = ({ rows, caption }: { rows: { name: string; m: Measures }[]; caption: string }) => (
  <div class="wide"><table><caption>{caption}</caption><thead><tr><th />{rows.map((r, i) => <th key={i}>{r.name}</th>)}</tr></thead><tbody>{HEADS.map(([k, h]) => <tr key={k}><th scope="row">{h}</th>{rows.map((r, i) => <td key={i}>{r.m[k]}</td>)}</tr>)}</tbody></table></div>
)

/* ---------- The experiment over several seeds ---------- */

function Lab({ shell, experiments, again }: { shell: Shell; experiments: Experiment[]; again(): void }) {
  const [hour, setHour] = useState(21), [seeds, setSeeds] = useState(10)
  const { act, busy, offline, canWrite } = shell
  return (
    <div>
      <h2>What if the library stayed open longer?</h2>
      <p>Each town lives seven days, then splits in two. One keeps the usual hours, the other closes later. After seven more days they are compared.</p>
      {canWrite && <form class="actions" onSubmit={async e => { e.preventDefault(); if (await act('cosmos.compare', { hour, seeds }, 'Experiment finished.')) again() }}>
        <label class="field">Close at<select value={hour} onChange={e => setHour(Number(e.currentTarget.value))}>{[19, 20, 21, 22].map(h => <option key={h} value={h}>{h}:00</option>)}</select></label>
        <label class="field">Towns<select value={seeds} onChange={e => setSeeds(Number(e.currentTarget.value))}>{[5, 10, 20, 30].map(n => <option key={n} value={n}>{n}</option>)}</select></label>
        <button class="primary" disabled={busy || offline}>Run the experiment</button></form>}
      {experiments.map((e, i) => i === 0 ? <Result key={e.id} e={e} shell={shell} again={again} /> : null)}
      {experiments.length > 1 && <details class="more"><summary>Earlier experiments ({experiments.length - 1})</summary>{experiments.slice(1).map(e => <Result key={e.id} e={e} shell={shell} again={again} />)}</details>}
    </div>
  )
}

const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b), k = s.length >> 1; return s.length % 2 ? s[k]! : (s[k - 1]! + s[k]!) / 2 }
const neat = (n: number) => String(Math.round(n * 100) / 100)
const range = (xs: number[]) => (Math.min(...xs) === Math.max(...xs) ? `${neat(xs[0]!)} in every town` : `${neat(median(xs))}, from ${neat(Math.min(...xs))} to ${neat(Math.max(...xs))}`)

function Result({ e, shell, again }: { e: Experiment; shell: Shell; again(): void }) {
  const [seed, setSeed] = useState<number | null>(null)
  const n = e.trials.length, more = (k: keyof Measures) => e.trials.filter(t => t.longer[k] > t.same[k]).length
  const of = (k: number) => (k === n ? `all ${n}` : `${k} of ${n}`), t = e.trials.find(x => x.seed === seed)
  return (
    <figure class="result">
      <figcaption><b>Closing at {e.hour}:00 instead of {USUAL_CLOSE}:00.</b> Visits rose in {of(more('visits'))} towns, and so did the average queue in {of(more('averageQueue'))}. The two librarians worked {neat(median(e.trials.map(x => x.longer.staffHours)))} hours together instead of {neat(median(e.trials.map(x => x.same.staffHours)))}.</figcaption>
      <p class="key"><span class="same">Closes at {USUAL_CLOSE}:00</span><span class="longer">Closes at {e.hour}:00</span></p>
      <Strip e={e} k="visits" name="Visits in seven days" seed={seed} pick={setSeed} />
      <Strip e={e} k="averageQueue" name="People waiting, on average" seed={seed} pick={setSeed} />
      <Strip e={e} k="staffHours" name="Staff hours, both librarians" seed={seed} pick={setSeed} />
      <p class="quiet" aria-live="polite">{t ? `Town with seed ${t.seed}: ${t.same.visits} visits became ${t.longer.visits}, and the average queue went from ${t.same.averageQueue} to ${t.longer.averageQueue}.` : 'Each dot is one town, and the bar is the middle one. Point at a dot to follow that town.'}</p>
      <details class="more"><summary>All numbers</summary><div class="wide"><table><caption>Middle value and range over {n} towns</caption><thead><tr><th /><th>{USUAL_CLOSE}:00</th><th>{e.hour}:00</th></tr></thead><tbody>{HEADS.map(([k, h]) => <tr key={k}><th scope="row">{h}</th><td>{range(e.trials.map(x => x.same[k]))}</td><td>{range(e.trials.map(x => x.longer[k]))}</td></tr>)}</tbody></table></div>
        <div class="wide"><table><caption>Each town</caption><thead><tr><th>Seed</th><th>Visits {USUAL_CLOSE}:00</th><th>Visits {e.hour}:00</th><th>Queue {USUAL_CLOSE}:00</th><th>Queue {e.hour}:00</th></tr></thead><tbody>{e.trials.map(x => <tr key={x.seed}><td>{x.seed}</td><td>{x.same.visits}</td><td>{x.longer.visits}</td><td>{x.same.averageQueue}</td><td>{x.longer.averageQueue}</td></tr>)}</tbody></table></div></details>
      <details class="more"><summary>What this rests on</summary><Assumptions /></details>
      <p class="quiet">Run {when(e.at)}. This describes the model only, not a real library. {shell.canWrite && <button type="button" class="link" onClick={async () => { if (await shell.act('cosmos.forget', { experimentId: e.id }, 'Experiment deleted.') !== undefined) again() }}>Delete this result</button>}</p>
    </figure>
  )
}

function Strip({ e, k, name, seed, pick }: { e: Experiment; k: keyof Measures; name: string; seed: number | null; pick(s: number | null): void }) {
  const top = Math.max(...e.trials.flatMap(t => [t.same[k], t.longer[k]])), unit = 10 ** Math.floor(Math.log10(top || 1)), max = Math.ceil(top / unit * 2) / 2 * unit || 1
  const Row = ({ of }: { of: 'same' | 'longer' }) => {
    const stack = new Map<number, number>(), step = Math.min(6, 36 / e.trials.length)
    const all = e.trials.map(t => t[of][k])
    if (new Set(all).size === 1) return <div class={`track ${of}`}><span class="dot" style={{ left: `${all[0]! / max * 100}%`, top: '50%' }} /><span class="only" style={{ right: `${100 - all[0]! / max * 100}%` }}>{neat(all[0]!)} in every town</span></div>
    return <div class={`track ${of}`}>
      <i class="mid" style={{ left: `${median(e.trials.map(t => t[of][k])) / max * 100}%` }} />
      {e.trials.map(t => { const v = t[of][k], n = stack.get(v) ?? 0; stack.set(v, n + 1); return <span key={t.seed} class={`dot${seed === t.seed ? ' on' : seed !== null ? ' dim' : ''}`} style={{ left: `${v / max * 100}%`, top: `calc(50% + ${(n % 2 ? 1 : -1) * Math.ceil(n / 2) * step}px)` }} title={`Seed ${t.seed}: ${v}`} onPointerEnter={() => pick(t.seed)} onPointerLeave={() => pick(null)} /> })}
    </div>
  }
  return <div class="strip" role="img" aria-label={`${name}. Closing at ${USUAL_CLOSE}: ${range(e.trials.map(t => t.same[k]))}. Closing at ${e.hour}: ${range(e.trials.map(t => t.longer[k]))}.`}>
    <h3>{name}</h3><Row of="same" /><Row of="longer" /><p class="ends"><span>0</span><span>{neat(max / 2)}</span><span>{neat(max)}</span></p></div>
}
