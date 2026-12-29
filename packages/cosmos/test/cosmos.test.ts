import test from 'node:test'
import assert from 'node:assert/strict'
import { AWAY_CAP, DAY, RESIDENTS, advance, awaySteps, branch, compare, measure, newTown, newWorld, replayTo, replayWorld, run, setHours, step } from '../src/index.ts'

const make = () => newWorld({ id: 'town_1', name: 'T', seed: 7, at: '2026-01-01T00:00:00.000Z', by: 'Asha' })
const T = '2026-01-01T00:00:00.000Z'

test('the same seed and log give the same town, however the steps are cut up', async () => {
  let w = await advance(await make(), 7 * DAY, T)
  w = setHours(w, 21)
  for (const n of [1, 5, 90, 400]) w = await advance(w, n, T)
  assert.deepEqual((await replayWorld(w)), { matches: true, steps: 7 * DAY + 496, kept: w.digest, replayed: w.digest })
  assert.notDeepEqual(replayTo(8, w.inputs, w.town.step), w.town, 'another seed is another town')
  assert.equal((await replayWorld({ ...w, town: { ...w.town, goods: 99 } })).matches, false, 'an altered town is noticed')
  assert.equal((await replayWorld({ ...w, inputs: [] })).matches, false, 'an altered log is noticed')
})

test('changing one branch leaves the other as it was', async () => {
  const w = await advance(await make(), 10 * DAY, T), before = structuredClone(w)
  let b = await branch(w, 7 * DAY, { id: 'town_2', name: 'B', at: T, by: 'Asha' })
  assert.deepEqual(b.town, replayTo(7, [], 7 * DAY))
  b = await advance(setHours(b, 21), 3 * DAY, T)
  assert.deepEqual(w, before)
  assert.deepEqual(b.town.days.slice(0, 7), w.town.days.slice(0, 7), 'the shared past is the same')
  assert.notDeepEqual(b.town.days.slice(7), w.town.days.slice(7))
  const same = await advance(await branch(w, 7 * DAY, { id: 'town_3', name: 'C', at: T, by: '' }), 3 * DAY, T)
  assert.equal(same.digest, w.digest, 'a branch with no change ends exactly where its parent did')
})

test('a branch from before a change does not carry the change', async () => {
  let w = setHours(await advance(await make(), 2 * DAY, T), 20)
  w = await advance(w, DAY, T)
  assert.equal((await branch(w, 2 * DAY, { id: 'town_2', name: 'B', at: T, by: '' })).inputs.length, 0)
  assert.equal((await branch(w, 3 * DAY, { id: 'town_2', name: 'B', at: T, by: '' })).inputs.length, 1)
  await assert.rejects(branch(w, 4 * DAY, { id: 'town_2', name: 'B', at: T, by: '' }), { code: 'invalid' })
})

test('a town left running lives at most one day alone, and says what was skipped', async () => {
  const w = { ...await make(), playing: { since: T, speed: 4 } }
  assert.deepEqual(awaySteps(w, '2026-01-01T00:00:10.000Z'), { steps: 40, skipped: 0 })
  assert.deepEqual(awaySteps(w, '2026-01-01T01:00:00.000Z'), { steps: AWAY_CAP, skipped: 14400 - AWAY_CAP })
  assert.deepEqual(awaySteps(w, '2025-01-01T00:00:00.000Z'), { steps: 0, skipped: 0 }, 'a clock set back runs nothing')
})

test('people and counts stay possible at every step', () => {
  for (const seed of [1, 2, 3, 99]) {
    const t = newTown()
    for (let i = 0; i < 21 * DAY; i++) {
      step(t, seed, [{ step: 9 * DAY + 60, type: 'library-close', hour: 14 }, { step: 12 * DAY, type: 'library-close', hour: 22 }])
      const now = i % DAY, open = now >= 40 && now < t.closeHour * 4
      assert.equal(new Set(t.queue).size, t.queue.length)
      assert.ok(t.queue.every(q => t.people[q]!.doing === 'waiting' && t.people[q]!.place === 'library' && q !== t.desk?.who))
      if (!open) assert.ok(!t.queue.length && !t.desk && t.people.every(p => p.place !== 'library'), `someone is in the closed library at step ${i}`)
      assert.ok(t.materials >= 0)
      if (open) assert.ok(t.people.some((p, k) => RESIDENTS[k]!.job === 'librarian' && p.place === 'library'), 'someone is on duty while it is open')
    }
    assert.equal(t.days.length, 21)
    for (const d of t.days) assert.ok(d.deskMinutes <= d.staffMinutes)
  }
})

test('the experiment forks at day seven, uses the same chances, and repeats exactly', () => {
  const a = compare([1, 2, 3, 4, 5], 21)
  assert.deepEqual(a, compare([1, 2, 3, 4, 5], 21))
  for (const t of a) {
    assert.deepEqual(t.same, measure(replayTo(t.seed, [], 14 * DAY).days.slice(7)), 'the unchanged branch is the plain town')
    assert.equal(t.longer.staffHours - t.same.staffHours, 21, 'three more hours on seven days')
    assert.ok(t.longer.visits > t.same.visits)
  }
  assert.ok(new Set(a.map(t => t.longer.visits)).size > 1, 'seeds vary')
  assert.equal(run(newTown(), 1, [], 0).step, 0)
})
