import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHost, type CallName, type Calls, type Host } from '../src/index.ts'
import { LOCAL } from '@genesis/identity'
import { MemoryRegistry } from '@genesis/storage/memory'
import { SqliteRegistry } from '@genesis/storage/sqlite'
import type { ProfileRegistry } from '@genesis/storage/types'
import { SAMPLE_CONVERSATION, SAMPLE_TITLE } from '@genesis/hero'
import { openSealed, sealCopy } from '@genesis/transfer'
import type { ProjectExport } from '@genesis/contracts'

export async function ask<N extends CallName>(h: Host, p: string, name: N, args: Calls[N][0]): Promise<Calls[N][1]> {
  const r = await h.call(LOCAL, p, name, args)
  if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code })
  return r.result as Calls[N][1]
}
async function build(h: Host, p: string) {
  const { projectId, conversationId } = await ask(h, p, 'conversation.collect', { title: SAMPLE_TITLE, text: SAMPLE_CONVERSATION, source: { kind: 'sample' } })
  const { planId } = await ask(h, p, 'plan.offline', { projectId, conversationId })
  const plan = (await ask(h, p, 'project.open', { projectId })).plans[0]!
  const { taskIds } = await ask(h, p, 'plan.accept', { projectId, planId, version: 1, picks: plan.data.items.slice(0, 3).map(i => ({ itemId: i.id, title: i.title })) })
  return { projectId, conversationId, planId, taskIds, plan }
}
const main = async (h: Host) => (await ask(h, '', 'workspaces.list', {}))[0]!.id

for (const engine of ['memory', 'sqlite'] as const) {
  test(`first demonstration on ${engine}`, async () => {
    const dir = mkdtempSync(join(tmpdir(), 'genesis-'))
    let reg: ProfileRegistry = engine === 'memory' ? new MemoryRegistry() : new SqliteRegistry(dir)
    let h = createHost(reg, '0.0.0-test')
    try {
      const p = await main(h)
      const { projectId, taskIds, plan } = await build(h, p)
      assert.equal(plan.data.items.length, 4)
      let v = await ask(h, p, 'project.open', { projectId })
      assert.deepEqual(v.progress, { done: 0, total: 3, stage: 'underway' })
      for (const t of v.traces) assert.ok(t.source && t.plan && t.source.passage.text.includes(t.plan.item.quote), 'every task traces to the words it came from')

      await ask(h, p, 'task.move', { projectId, taskId: taskIds[0]!, version: 1, status: 'done' })
      await ask(h, p, 'task.move', { projectId, taskId: taskIds[2]!, version: 1, status: 'doing' })
      assert.equal((await ask(h, p, 'projects.list', {}))[0]!.next, v.tasks[2]!.data.title, 'a started task comes next')
      await ask(h, p, 'task.move', { projectId, taskId: taskIds[2]!, version: 2, status: 'todo' })
      const capsule = { app: 'board' as const, beside: null, split: 50, view: 'kanban' as const, projectId, taskId: taskIds[1]!, installId: null, draftId: null, worldId: null, draft: { title: '', text: 'half a thought' } }
      await ask(h, p, 'capsule.save', capsule)

      await h.close()
      if (engine === 'sqlite') reg = new SqliteRegistry(dir)
      h = createHost(reg, '0.0.0-test')
      assert.deepEqual(await ask(h, p, 'capsule.get', {}), capsule)
      v = await ask(h, p, 'project.open', { projectId })
      assert.equal(v.progress.done, 1)

      const file = JSON.parse(JSON.stringify(await ask(h, p, 'copy.export', { projectId }))) as ProjectExport
      const clean = await ask(h, p, 'workspaces.create', { name: 'Clean' })
      assert.deepEqual(await ask(h, clean.id, 'projects.list', {}), [])
      assert.equal((await ask(h, clean.id, 'copy.inspect', { file })).relation, 'new')
      assert.deepEqual(await ask(h, clean.id, 'projects.list', {}), [], 'looking at a file stores nothing')
      const receipt = await ask(h, clean.id, 'copy.restore', { file })
      assert.deepEqual(receipt.agrees, { conversation: true, board: true, history: true })
      assert.deepEqual(await ask(h, clean.id, 'project.open', { projectId }), v)
      assert.deepEqual((await ask(h, clean.id, 'copy.export', { projectId })).digests, file.digests)
    } finally { await h.close(); rmSync(dir, { recursive: true, force: true }) }
  })
}

test('a copy goes back and forth between two devices, and separate changes are refused', async () => {
  const laptop = createHost(new MemoryRegistry(), 't'), phone = createHost(new MemoryRegistry(), 't')
  const l = await main(laptop), ph = await main(phone)
  const { projectId, taskIds } = await build(laptop, l)
  const one = await ask(laptop, l, 'copy.export', { projectId })
  await ask(phone, ph, 'copy.restore', { file: one })
  await ask(phone, ph, 'task.move', { projectId, taskId: taskIds[0]!, version: 1, status: 'done' })
  await ask(phone, ph, 'task.add', { projectId, title: 'Added on the phone' })
  const two = await ask(phone, ph, 'copy.export', { projectId })
  const seen = await ask(laptop, l, 'copy.inspect', { file: two })
  assert.equal(seen.relation, 'ahead')
  assert.equal(seen.newEvents, 2)
  assert.deepEqual((await ask(laptop, l, 'copy.restore', { file: two })).agrees, { conversation: true, board: true, history: true })
  assert.equal((await ask(laptop, l, 'project.open', { projectId })).tasks.length, 4)
  assert.equal((await ask(laptop, l, 'copy.inspect', { file: two })).relation, 'same')
  await assert.rejects(ask(laptop, l, 'copy.restore', { file: one }), { code: 'conflict' })
  await ask(laptop, l, 'task.add', { projectId, title: 'Laptop only' })
  await ask(phone, ph, 'task.add', { projectId, title: 'Phone only' })
  const three = await ask(phone, ph, 'copy.export', { projectId })
  assert.equal((await ask(laptop, l, 'copy.inspect', { file: three })).relation, 'diverged')
  await assert.rejects(ask(laptop, l, 'copy.restore', { file: three }), { code: 'conflict' })
  assert.equal((await ask(laptop, l, 'project.open', { projectId })).tasks.at(-1)!.data.title, 'Laptop only')
})

test('an altered copy is refused and nothing is stored', async () => {
  const h = createHost(new MemoryRegistry(), 't')
  const p = await main(h)
  const { projectId } = await build(h, p)
  const good = await ask(h, p, 'copy.export', { projectId })
  const clean = await ask(h, p, 'workspaces.create', { name: 'Clean' })
  const spoil: [string, (f: ProjectExport) => void][] = [
    ['board edited', f => { const t = f.objects.find(o => o.kind === 'task')!; (t.data as { status: string }).status = 'done' }],
    ['history edited', f => { f.events[1]!.summary = 'Something else' }],
    ['event removed', f => { f.events.splice(1, 1) }],
    ['newer schema', f => { f.schemaVersion = 99 }],
    ['wrong format', f => { (f as { format: string }).format = 'other' }],
    ['extra field', f => { (f.objects[0] as unknown as Record<string, unknown>).script = 'x' }],
    ['fingerprint changed', f => { f.digests.board = '0'.repeat(64) }],
  ]
  for (const [name, fn] of spoil) {
    const f = structuredClone(good)
    fn(f)
    await assert.rejects(ask(h, clean.id, 'copy.restore', { file: f }), Error, name)
    assert.deepEqual(await ask(h, clean.id, 'projects.list', {}), [], name)
  }
})

test('workspaces cannot reach each other', async () => {
  const h = createHost(new MemoryRegistry(), 't')
  const p = await main(h)
  const { projectId, taskIds } = await build(h, p)
  const other = await ask(h, p, 'workspaces.create', { name: 'Other' })
  await assert.rejects(ask(h, other.id, 'project.open', { projectId }), { code: 'not-found' })
  await assert.rejects(ask(h, other.id, 'copy.export', { projectId }), { code: 'not-found' })
  await assert.rejects(ask(h, other.id, 'task.move', { projectId, taskId: taskIds[0]!, version: 1, status: 'done' }), { code: 'not-found' })
  await assert.rejects(ask(h, 'prof_../../x', 'projects.list', {}), { code: 'invalid' })
  assert.equal((await h.call(LOCAL, p, 'constructor', {})).ok, false)
})

test('stale edits and repeated accepts are refused', async () => {
  const h = createHost(new MemoryRegistry(), 't')
  const p = await main(h)
  const { projectId, taskIds, planId, plan } = await build(h, p)
  await ask(h, p, 'task.move', { projectId, taskId: taskIds[0]!, version: 1, status: 'doing' })
  await assert.rejects(ask(h, p, 'task.move', { projectId, taskId: taskIds[0]!, version: 1, status: 'done' }), { code: 'conflict' })
  const first = plan.data.items[0]!
  await assert.rejects(ask(h, p, 'plan.accept', { projectId, planId, version: 2, picks: [{ itemId: first.id, title: first.title }] }), { code: 'conflict' })
  const last = plan.data.items[3]!
  await ask(h, p, 'plan.accept', { projectId, planId, version: 2, picks: [{ itemId: last.id, title: last.title }] })
  assert.equal((await ask(h, p, 'project.open', { projectId })).tasks.length, 4, 'items left out can be accepted later')
})

test('deleting needs the project name and removes content, history and capsule target', async () => {
  const h = createHost(new MemoryRegistry(), 't')
  const p = await main(h)
  const { projectId } = await build(h, p)
  await ask(h, p, 'capsule.save', { app: 'board', beside: null, split: 50, view: 'list', projectId, taskId: null, installId: null, draftId: null, worldId: null, draft: { title: '', text: '' } })
  await assert.rejects(ask(h, p, 'project.delete', { projectId, confirmTitle: 'nope' }), { code: 'invalid' })
  await ask(h, p, 'project.delete', { projectId, confirmTitle: SAMPLE_TITLE })
  assert.deepEqual(await ask(h, p, 'projects.list', {}), [])
  assert.equal((await ask(h, p, 'capsule.get', {})).projectId, null)
})

test('a protected copy opens with its password and nothing else', async () => {
  const sealed = JSON.parse(JSON.stringify(await sealCopy('{"secret":"അമ്മ"}', 'three plain words'))) as Record<string, unknown>
  assert.ok(!JSON.stringify(sealed).includes('secret'))
  assert.equal(await openSealed(sealed, 'three plain words'), '{"secret":"അമ്മ"}')
  await assert.rejects(openSealed(sealed, 'three plain word'), { code: 'denied' })
  await assert.rejects(openSealed({ ...sealed, data: `A${String(sealed.data).slice(1)}` }, 'wrong anyway'), { code: 'denied' })
  await assert.rejects(openSealed({ ...sealed, iterations: 1e9 }, 'three plain words'), { code: 'invalid' })
  await assert.rejects(sealCopy('x', 'short'), { code: 'invalid' })
})

test('a deleted workspace is gone for good, and its name must be typed', async () => {
  const h = createHost(new MemoryRegistry(), 't')
  const p = await main(h)
  const w = await ask(h, p, 'workspaces.create', { name: 'Trial' })
  await assert.rejects(ask(h, w.id, 'workspace.delete', { confirmName: 'trial' }), { code: 'invalid' })
  await ask(h, w.id, 'workspace.delete', { confirmName: 'Trial' })
  await assert.rejects(ask(h, w.id, 'projects.list', {}), { code: 'not-found' })
})
