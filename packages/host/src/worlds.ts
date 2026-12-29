import { GenesisError, id as checkId, int, oneOf, text } from '@genesis/contracts'
import * as c from '@genesis/cosmos'
import type { Access } from '@genesis/identity'
import type { Env } from '@genesis/kernel'
import type { ProfileStore } from '@genesis/storage/types'
import type { Handler } from './apps.ts'

export interface WorldCard { id: string; name: string; seed: number; step: number; playing: boolean; parent: c.World['parent']; createdAt: string }
type At = { worldId: string; version: number }
export interface WorldCalls {
  'cosmos.list': [Record<string, never>, { worlds: WorldCard[]; experiments: c.Experiment[] }]
  'cosmos.open': [{ worldId: string }, c.World]
  'cosmos.create': [{ name: string; seed: number }, c.World]
  'cosmos.run': [At & { steps: number }, c.World]
  'cosmos.play': [At & { speed: number | null }, c.World]
  /** Lets a running town live what it missed, up to one day of its own. */
  'cosmos.catchUp': [{ worldId: string }, { world: c.World; steps: number; skipped: number }]
  'cosmos.hours': [At & { hour: number }, c.World]
  'cosmos.branch': [{ worldId: string; step: number; name: string }, c.World]
  'cosmos.replay': [{ worldId: string }, c.ReplayResult]
  'cosmos.delete': [{ worldId: string }, null]
  'cosmos.compare': [{ hour: number; seeds: number }, c.Experiment]
  'cosmos.forget': [{ experimentId: string }, null]
}

/** Towns belong to a workspace. They touch no project and no other town. */
export function worldHandlers({ env, access }: { env: Env; access: Access }): Record<keyof WorldCalls, Handler> {
  const ids = async (s: ProfileStore) => { const v = await s.getMeta('cosmos'); return Array.isArray(v) ? (v as string[]) : [] }
  const experiments = async (s: ProfileStore) => { const v = await s.getMeta('cosmos.experiments'); return Array.isArray(v) ? (v as c.Experiment[]) : [] }
  async function world(s: ProfileStore, v: unknown): Promise<c.World> {
    const id = checkId(v, 'Town'), w = (await ids(s)).includes(id) ? await s.getMeta(`cosmos:${id}`) : null
    if (!w) throw new GenesisError('not-found', 'That town is not in this workspace.')
    return w as c.World
  }
  const at = async (s: ProfileStore, a: Record<string, unknown>) => {
    const w = await world(s, a.worldId)
    if (w.version !== int(a.version, 'Version', 1)) throw new GenesisError('conflict', 'This town moved on somewhere else. It now shows the newer state.')
    return w
  }
  const keep = async (s: ProfileStore, w: c.World) => { await s.setMeta(`cosmos:${w.id}`, w); return w }
  const name = (v: unknown) => text(typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : v, 'The town’s name', c.WORLD_LIMITS.name)
  async function add(s: ProfileStore, make: (id: string) => Promise<c.World>): Promise<c.World> {
    const all = await ids(s)
    if (all.length >= c.WORLD_LIMITS.worlds) throw new GenesisError('invalid', `A workspace can hold ${c.WORLD_LIMITS.worlds} towns. Delete one first.`)
    const w = await keep(s, await make(env.id('town')))
    await s.setMeta('cosmos', [...all, w.id])
    return w
  }
  return {
    async 'cosmos.list'({ store }) {
      const worlds = await Promise.all((await ids(store)).map(i => world(store, i)))
      return { worlds: worlds.map((w): WorldCard => ({ id: w.id, name: w.name, seed: w.seed, step: w.town.step, playing: w.playing !== null, parent: w.parent, createdAt: w.createdAt })), experiments: await experiments(store) }
    },
    'cosmos.open': ({ store }, a) => world(store, a.worldId),
    'cosmos.create': ({ store, who }, a) => add(store, id => c.newWorld({ id, name: name(a.name), seed: seed(a.seed), at: env.now(), by: who.name })),
    async 'cosmos.run'({ store }, a) {
      const steps = int(a.steps, 'Steps', 1)
      if (steps > c.WORLD_LIMITS.stepsAtOnce) throw new GenesisError('invalid', 'A town can move on by at most 28 days at once.')
      return keep(store, await c.advance(await at(store, a), steps, env.now()))
    },
    async 'cosmos.play'({ store }, a) {
      const w = await at(store, a), speed = a.speed === null ? null : Number(oneOf(String(a.speed), c.SPEEDS.map(String), 'Speed'))
      return keep(store, { ...w, version: w.version + 1, playing: speed === null ? null : { since: env.now(), speed } })
    },
    async 'cosmos.catchUp'({ store }, a) {
      const w = await world(store, a.worldId), { steps, skipped } = c.awaySteps(w, env.now())
      return { world: steps || skipped ? await keep(store, await c.advance(w, steps, env.now())) : w, steps, skipped }
    },
    'cosmos.hours': async ({ store }, a) => keep(store, c.setHours(await at(store, a), c.checkHour(a.hour))),
    'cosmos.branch': async ({ store, who }, a) => { const w = await world(store, a.worldId); return add(store, id => c.branch(w, int(a.step, 'Step'), { id, name: name(a.name), at: env.now(), by: who.name })) },
    'cosmos.replay': async ({ store }, a) => c.replayWorld(await world(store, a.worldId)),
    async 'cosmos.delete'({ store, who, workspaceId }, a) {
      const w = await world(store, a.worldId)
      await store.setMeta('cosmos', (await ids(store)).filter(i => i !== w.id))
      await store.setMeta(`cosmos:${w.id}`, null)
      await access.log(workspaceId, who.name, `Deleted the town ${w.name}`)
      return null
    },
    async 'cosmos.compare'({ store, who }, a) {
      const n = int(a.seeds, 'The number of towns', 2), hour = c.checkHour(a.hour)
      if (n > c.WORLD_LIMITS.seeds) throw new GenesisError('invalid', `Compare at most ${c.WORLD_LIMITS.seeds} towns.`)
      if (hour <= c.USUAL_CLOSE) throw new GenesisError('invalid', 'Choose a closing time later than 18:00.')
      const e: c.Experiment = { id: env.id('exp'), at: env.now(), by: who.name, model: c.MODEL, hour, forkDay: 7, days: 7, trials: c.compare(Array.from({ length: n }, (_, i) => i + 1), hour) }
      await store.setMeta('cosmos.experiments', [e, ...(await experiments(store))].slice(0, c.WORLD_LIMITS.experiments))
      return e
    },
    async 'cosmos.forget'({ store }, a) { const id = checkId(a.experimentId, 'Experiment'); await store.setMeta('cosmos.experiments', (await experiments(store)).filter(e => e.id !== id)); return null },
  }
}
function seed(v: unknown): number {
  const n = int(v, 'The seed')
  if (n > 999_999) throw new GenesisError('invalid', 'The seed should be a number up to 999999.')
  return n
}
