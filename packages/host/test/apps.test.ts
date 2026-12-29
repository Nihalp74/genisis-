import test from 'node:test'
import assert from 'node:assert/strict'
import { createHost, type CallName, type Calls } from '../src/index.ts'
import { blankApp, latest, type AppDef } from '@genesis/forge'
import { LOCAL } from '@genesis/identity'
import { MemoryRegistry } from '@genesis/storage/memory'

async function setUp() {
  const h = createHost(new MemoryRegistry(), 't')
  const on = (w: string) => async <N extends CallName>(name: N, args: Calls[N][0]): Promise<Calls[N][1]> => {
    const r = await h.call(LOCAL, w, name, args)
    if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code })
    return r.result as Calls[N][1]
  }
  return { on, ask: on((await on('')('workspaces.list', {}))[0]!.id) }
}
const TRIP: AppDef = { ...blankApp(), name: 'Trip', permissions: ['tasks.add'], addTasks: 'Put the rest on the board', sections: [{ id: 'pack', title: 'Pack', items: [{ id: 'passport', kind: 'check', text: 'Passport' }, { id: 'charger', kind: 'check', text: 'Charger' }, { id: 'why', kind: 'text', text: 'Why are you going?' }] }] }

test('an app goes from FORGE to the catalog to installed, and away again', async () => {
  const { on, ask } = await setUp()
  const { projectId } = await ask('note.add', { title: 'Kerala', text: 'One line' })
  const { draftId } = await ask('forge.create', {})
  await assert.rejects(ask('forge.save', { draftId, version: 1, def: { ...TRIP, permissions: [] } }), { code: 'invalid' }, 'an app that hides what it needs is not saved')
  await ask('forge.save', { draftId, version: 1, def: TRIP })
  const { listingId } = await ask('catalog.add', { draftId, version: 2 })
  await assert.rejects(ask('catalog.add', { draftId, version: 2 }), { code: 'conflict' })
  assert.deepEqual(await ask('apps.list', {}), [], 'being in the catalog runs nothing')
  const entry = async () => (await ask('catalog.list', {})).find(l => l.id === listingId)!
  let l = await entry()
  await assert.rejects(ask('apps.install', { listingId, digest: l.digest, permissions: [] }), { code: 'conflict' }, 'agreeing to less than it asks for is not an install')
  const { installId } = await ask('apps.install', { listingId, digest: l.digest, permissions: ['tasks.add'] })

  await ask('apps.save', { installId, version: 1, ticks: ['passport'], answers: { why: 'Family' } })
  for (const [ticks, answers] of [[['why'], {}], [['nothing'], {}], [['task_1'], {}], [[], { passport: 'x' }], [[], { why: 'x'.repeat(6000) }]] as const)
    await assert.rejects(ask('apps.save', { installId, version: 2, ticks: [...ticks], answers }), { code: 'invalid' })
  await assert.rejects(ask('apps.save', { installId, version: 1, ticks: [], answers: {} }), { code: 'conflict' })
  assert.deepEqual(await ask('apps.send', { installId, version: 2, projectId }), { added: 1 })
  await assert.rejects(ask('apps.send', { installId, version: 3, projectId }), { code: 'invalid' }, 'a step is added once')
  const p = await ask('project.open', { projectId })
  assert.deepEqual(p.tasks.map(t => [t.data.title, t.data.madeBy]), [['Charger', 'Trip']])

  // A new release: what was shown before no longer counts, and answers are kept where they still fit.
  const { addTasks: _, ...quiet } = TRIP
  await ask('forge.save', { draftId, version: 2, def: { ...quiet, permissions: [], sections: [{ ...TRIP.sections[0]!, items: TRIP.sections[0]!.items.slice(1) }] } })
  assert.equal((await ask('catalog.add', { draftId, version: 3 })).release, 2)
  await assert.rejects(ask('apps.install', { listingId, digest: l.digest, permissions: ['tasks.add'] }), { code: 'conflict' }, 'an old look does not approve a new release')
  l = await entry()
  assert.deepEqual(l.installed, { id: installId, release: 1, granted: ['tasks.add'] })
  await ask('apps.install', { listingId, digest: l.digest, permissions: [] })
  const { app } = await ask('apps.open', { installId, projectId })
  assert.deepEqual([app.release, app.granted, app.run.ticks, app.run.answers], [2, [], [], { why: 'Family' }])
  await assert.rejects(ask('apps.send', { installId, version: app.version, projectId }), { code: 'denied' }, 'a right the new release gave up is gone')

  await ask('apps.finish', { installId, version: app.version })
  assert.equal((await ask('apps.open', { installId, projectId })).app.past.length, 1)
  await ask('forge.revert', { draftId, version: 3, revision: 2 })
  assert.deepEqual(latest(await ask('forge.open', { draftId })).def, TRIP)
  await ask('catalog.remove', { listingId })
  assert.equal((await ask('apps.list', {})).length, 1, 'leaving the catalog does not remove an installed app')
  await ask('apps.remove', { installId })
  await assert.rejects(ask('apps.open', { installId, projectId }), { code: 'not-found' })
  await ask('forge.delete', { draftId })
  await assert.rejects(ask('forge.open', { draftId }), { code: 'not-found' })

  // Work done with an app stays readable in a copy, and names the app.
  const file = JSON.parse(JSON.stringify(await ask('copy.export', { projectId }))) as unknown
  const there = on((await ask('workspaces.create', { name: 'Clean' })).id)
  assert.deepEqual((await there('copy.restore', { file })).agrees, { conversation: true, board: true, history: true })
  assert.equal((await there('project.open', { projectId })).tasks[0]!.data.madeBy, 'Trip')
  assert.deepEqual(await there('apps.list', {}), [])
})

test('an installed app sees open tasks only when it was allowed to', async () => {
  const { ask } = await setUp()
  const { projectId } = await ask('note.add', { title: 'Kerala', text: 'One line' })
  const { taskId } = await ask('task.add', { projectId, title: 'Call' })
  const [weekly, sharing] = await ask('catalog.list', {})
  assert.ok(weekly!.bundled)
  await assert.rejects(ask('catalog.remove', { listingId: weekly!.id }), { code: 'not-found' })
  const a = await ask('apps.install', { listingId: weekly!.id, digest: weekly!.digest, permissions: ['tasks.add', 'tasks.read'] })
  const b = await ask('apps.install', { listingId: sharing!.id, digest: sharing!.digest, permissions: [] })
  assert.deepEqual((await ask('apps.open', { installId: a.installId, projectId })).tasks, [{ id: taskId, title: 'Call' }])
  assert.equal((await ask('apps.open', { installId: a.installId, projectId: null })).tasks, null)
  assert.equal((await ask('apps.open', { installId: b.installId, projectId })).tasks, null)
  await ask('apps.save', { installId: a.installId, version: 1, ticks: [taskId, 'inbox'], answers: { win: 'Rest' } })
  await assert.rejects(ask('apps.save', { installId: b.installId, version: 1, ticks: [taskId], answers: {} }), { code: 'invalid' })
})
