export * from './town.ts'
import { GenesisError, canonical, sha256 } from '@genesis/contracts'
import { DAY, MODEL, USUAL_CLOSE, newTown, replayTo, run, type Town, type TownInput, type Trial } from './town.ts'

export const WORLD_LIMITS = { worlds: 50, experiments: 20, name: 60, days: 730, inputs: 500, seeds: 30, stepsAtOnce: 28 * DAY } as const
/** Steps for each second of real time. */
export const SPEEDS = [1, 4, 16] as const
/** A town left running never lives more than one day of its own while nobody looks. */
export const AWAY_CAP = DAY

export interface World {
  id: string; name: string; seed: number; model: number; version: number; createdAt: string; by: string
  /** Where it was branched from. The branch holds everything it needs, so it outlives its parent. */
  parent: { id: string; name: string; step: number } | null
  inputs: TownInput[]; town: Town; digest: string
  playing: { since: string; speed: number } | null
}
export interface Experiment { id: string; at: string; by: string; model: number; hour: number; forkDay: number; days: number; trials: Trial[] }

export const townDigest = (t: Town): Promise<string> => sha256(canonical(t))
export const checkHour = (v: unknown): number => {
  if (typeof v !== 'number' || !Number.isInteger(v) || v < 14 || v > 22) throw new GenesisError('invalid', 'The library can close at any full hour from 14:00 to 22:00.')
  return v
}
function sameRules(w: World): void {
  if (w.model !== MODEL) throw new GenesisError('unsupported', 'This town was made with earlier rules. You can look at it, but it cannot go on.')
}

export async function newWorld(o: { id: string; name: string; seed: number; at: string; by: string }): Promise<World> {
  const town = newTown()
  return { id: o.id, name: o.name, seed: o.seed, model: MODEL, version: 1, createdAt: o.at, by: o.by, parent: null, inputs: [], town, digest: await townDigest(town), playing: null }
}
/** Lives the given steps. If the town is playing, its clock starts again from now. */
export async function advance(w: World, steps: number, now: string): Promise<World> {
  sameRules(w)
  if (w.town.step + steps > WORLD_LIMITS.days * DAY) throw new GenesisError('invalid', `A town can live ${WORLD_LIMITS.days} days. Branch from an earlier day to go on.`)
  const town = run(w.town, w.seed, w.inputs, steps)
  return { ...w, version: w.version + 1, town, digest: await townDigest(town), playing: w.playing && { ...w.playing, since: now } }
}
/** What a running town lived while nobody looked, and how much was skipped. */
export function awaySteps(w: World, now: string): { steps: number; skipped: number } {
  if (!w.playing) return { steps: 0, skipped: 0 }
  const passed = Math.max(0, Math.floor((Date.parse(now) - Date.parse(w.playing.since)) / 1000 * w.playing.speed))
  const steps = Math.min(passed, AWAY_CAP, WORLD_LIMITS.days * DAY - w.town.step)
  return { steps, skipped: passed - steps }
}
export function setHours(w: World, hour: number): World {
  sameRules(w)
  const last = [...w.inputs].reverse().find(i => i.type === 'library-close')?.hour ?? USUAL_CLOSE
  if (hour === last) throw new GenesisError('conflict', `The library already closes at ${hour}:00.`)
  if (w.inputs.length >= WORLD_LIMITS.inputs) throw new GenesisError('invalid', 'This town has had too many changes.')
  const step = w.town.step
  return { ...w, version: w.version + 1, inputs: [...w.inputs.filter(i => i.step !== step), { step, type: 'library-close', hour }] }
}
/** A new town that shares the past up to a step and nothing after it. */
export async function branch(w: World, step: number, o: { id: string; name: string; at: string; by: string }): Promise<World> {
  sameRules(w)
  if (step > w.town.step) throw new GenesisError('invalid', 'The town has not lived that long yet.')
  const inputs = w.inputs.filter(i => i.step < step), town = replayTo(w.seed, inputs, step)
  return { id: o.id, name: o.name, seed: w.seed, model: MODEL, version: 1, createdAt: o.at, by: o.by, parent: { id: w.id, name: w.name, step }, inputs: structuredClone(inputs), town, digest: await townDigest(town), playing: null }
}
export interface ReplayResult { matches: boolean; steps: number; kept: string; replayed: string }
/** Lives the whole town again from its seed and log, and compares the end with what is stored. */
export async function replayWorld(w: World): Promise<ReplayResult> {
  sameRules(w)
  const replayed = await townDigest(replayTo(w.seed, w.inputs, w.town.step)), kept = await townDigest(w.town)
  return { matches: replayed === w.digest && kept === w.digest, steps: w.town.step, kept: w.digest, replayed }
}
