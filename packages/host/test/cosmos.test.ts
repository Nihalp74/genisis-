import test from 'node:test'
import assert from 'node:assert/strict'
import { createHost, type CallName, type Calls } from '../src/index.ts'
import { DAY } from '@genesis/cosmos'
import { LOCAL } from '@genesis/identity'
import { systemEnv } from '@genesis/kernel'
import { MemoryRegistry } from '@genesis/storage/memory'

test('a town is kept, branched, replayed and deleted, and a running one catches up to its limit', async () => {
  let now = Date.parse('2026-01-01T00:00:00.000Z')
  const h = createHost(new MemoryRegistry(), 't', { env: { ...systemEnv, now: () => new Date(now).toISOString() } })
  const on = (w: string) => async <N extends CallName>(name: N, args: Calls[N][0]): Promise<Calls[N][1]> => {
    const r = await h.call(LOCAL, w, name, args)
    if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code })
    return r.result as Calls[N][1]
  }
  const ask = on((await on('')('workspaces.list', {}))[0]!.id)
  let w = await ask('cosmos.create', { name: 'Riverside', seed: 3 })
  const worldId = w.id
  w = await ask('cosmos.run', { worldId, version: 1, steps: 7 * DAY })
  await assert.rejects(ask('cosmos.run', { worldId, version: 1, steps: 1 }), { code: 'conflict' })
  await assert.rejects(ask('cosmos.run', { worldId, version: 2, steps: 29 * DAY }), { code: 'invalid' })
  let b = await ask('cosmos.branch', { worldId, step: 7 * DAY, name: 'Open late' })
  for (const hour of [18, 23, 9.5]) await assert.rejects(ask('cosmos.hours', { worldId: b.id, version: 1, hour }))
  b = await ask('cosmos.hours', { worldId: b.id, version: 1, hour: 21 })
  b = await ask('cosmos.run', { worldId: b.id, version: 2, steps: 7 * DAY })
  assert.equal((await ask('cosmos.open', { worldId })).digest, w.digest, 'the other branch did not move')

  w = await ask('cosmos.play', { worldId, version: 2, speed: 4 })
  now += 3_600_000
  const c = await ask('cosmos.catchUp', { worldId })
  assert.deepEqual([c.steps, c.skipped, c.world.town.step], [DAY, 14400 - DAY, 8 * DAY])
  assert.deepEqual((await ask('cosmos.catchUp', { worldId })).steps, 0, 'time is counted once')
  await ask('cosmos.play', { worldId, version: c.world.version, speed: null })
  now += 3_600_000
  assert.equal((await ask('cosmos.catchUp', { worldId })).steps, 0, 'a paused town stands still')

  await ask('cosmos.delete', { worldId })
  assert.ok((await ask('cosmos.replay', { worldId: b.id })).matches, 'a branch outlives the town it came from')
  const e = await ask('cosmos.compare', { hour: 21, seeds: 5 })
  const all = await ask('cosmos.list', {})
  assert.deepEqual([all.worlds.map(x => x.name), all.experiments], [['Open late'], [e]])
  await ask('cosmos.forget', { experimentId: e.id })
  const other = on((await ask('workspaces.create', { name: 'Other' })).id)
  await assert.rejects(other('cosmos.open', { worldId: b.id }), { code: 'not-found' })
})
