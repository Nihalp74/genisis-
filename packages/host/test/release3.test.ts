import test from 'node:test'
import assert from 'node:assert/strict'
import { createHost, type CallName, type Calls } from '../src/index.ts'
import { LOCAL } from '@genesis/identity'
import { MemoryRegistry } from '@genesis/storage/memory'

async function setUp() {
  const h = createHost(new MemoryRegistry(), 't')
  const on = (w: string) => async <N extends CallName>(name: N, args: Calls[N][0]): Promise<Calls[N][1]> => {
    const r = await h.call(LOCAL, w, name, args)
    if (!r.ok) throw Object.assign(new Error(r.error.message), { code: r.error.code })
    return r.result as Calls[N][1]
  }
  const w = (await on('')('workspaces.list', {}))[0]!.id
  return { on, ask: on(w) }
}
type Ask = Awaited<ReturnType<typeof setUp>>['ask']
async function restoredElsewhere(on: (w: string) => Ask, ask: Ask, projectId: string) {
  const file = JSON.parse(JSON.stringify(await ask('copy.export', { projectId }))) as unknown
  const there = on((await ask('workspaces.create', { name: 'Clean' })).id)
  assert.deepEqual((await there('copy.restore', { file })).agrees, { conversation: true, board: true, history: true })
  return there
}

test('a note becomes tasks, and each keeps the words it came from after the note changes', async () => {
  const { on, ask } = await setUp()
  const { projectId, noteId } = await ask('note.add', { title: 'Lesson ideas', text: '# Ideas\nWe need to record the vowels\n\nTry flashcards\nLast line', fileName: 'ideas.md' })
  await ask('plan.offline', { projectId, conversationId: noteId })
  let v = await ask('project.open', { projectId })
  const plan = v.plans[0]!, [ , vowels, cards] = v.notes[0]!.data.passages
  await ask('plan.accept', { projectId, planId: plan.id, version: 1, picks: [{ itemId: plan.data.items[0]!.id, title: 'Record the vowels' }] })
  const { taskId } = await ask('passage.task', { projectId, sourceId: noteId, passageId: cards!.id, title: 'Try flashcards' })
  await ask('passage.link', { projectId, sourceId: noteId, passageId: vowels!.id, taskId })
  await assert.rejects(ask('passage.link', { projectId, sourceId: noteId, passageId: vowels!.id, taskId }), { code: 'conflict' })

  await ask('note.edit', { projectId, noteId, version: 1, title: 'Lesson ideas', text: 'New first line\nWe need to record the vowels\nLast line' })
  v = await ask('project.open', { projectId })
  assert.equal(v.notes[0]!.data.passages[1]!.id, vowels!.id, 'unchanged words keep their identity')
  const [a, b] = v.traces
  assert.deepEqual([a!.source!.passage.text, a!.source!.gone], ['We need to record the vowels', false])
  assert.deepEqual([b!.source!.passage.text, b!.source!.gone, b!.source!.version], ['Try flashcards', true, 1], 'removed words are still shown as they were')
  assert.equal(b!.links[0]!.passage.id, vowels!.id)
  await assert.rejects(ask('note.edit', { projectId, noteId, version: 1, title: 'x', text: 'y' }), { code: 'conflict' })
  await assert.rejects(ask('note.edit', { projectId, noteId, version: 2, title: 'x', text: ' \n ' }), { code: 'invalid' })
  assert.deepEqual((await (await restoredElsewhere(on, ask, projectId))('project.open', { projectId })).traces, v.traces)
})

test('a plan made before a note changed can still be accepted, and cites what it read', async () => {
  const { on, ask } = await setUp()
  const { projectId, noteId } = await ask('note.add', { title: 'N', text: 'We need to call Ravi' })
  const { planId } = await ask('plan.offline', { projectId, conversationId: noteId })
  await ask('note.edit', { projectId, noteId, version: 1, title: 'N', text: 'Nothing to do' })
  const item = (await ask('project.open', { projectId })).plans[0]!.data.items[0]!
  await ask('plan.accept', { projectId, planId, version: 1, picks: [{ itemId: item.id, title: item.title }] })
  const t = (await ask('project.open', { projectId })).traces[0]!
  assert.deepEqual([t.source!.passage.text, t.source!.gone], ['We need to call Ravi', true])
  await restoredElsewhere(on, ask, projectId)
})

const TALK = "A: We need to build flashcards for vowels\nB: Let's not add advertising\nA: We should record household words\nB: Fine"
async function planned() {
  const x = await setUp()
  const { projectId, conversationId } = await x.ask('conversation.collect', { title: 'P', text: TALK, source: { kind: 'paste' } })
  const { planId } = await x.ask('plan.import', { projectId, conversationId, author: 'Planner one', text: JSON.stringify({ goal: '', tasks: [
    { title: 'Build flashcards for vowels', source: 1 }, { title: 'Add advertising', source: 2 }, { title: 'Hire a designer', source: null }, { title: 'Build the flashcards for vowels', source: 1 }] }) })
  const open = () => x.ask('project.open', { projectId })
  return { ...x, projectId, planId, open }
}

test('the offline checks disagree where the source does not support the plan', async () => {
  const { ask, projectId, planId, open } = await planned()
  await ask('review.offline', { projectId, planId })
  const r = (await open()).reviews[0]!
  assert.deepEqual(r.data.findings.map(f => f.verdict), ['agree', 'drop', 'drop', 'drop', 'add'])
  assert.match(r.data.findings[1]!.reason, /says not to/)
  assert.equal(r.data.findings[4]!.title, 'Record household words')
  assert.equal((await open()).plans[0]!.version, 1, 'a review changes nothing by itself')
})

test('only approved points change the plan, and clashes are refused whole', async () => {
  const { on, ask, projectId, planId, open } = await planned()
  await ask('review.offline', { projectId, planId })
  await ask('review.import', { projectId, planId, author: 'Reviewer two', text: '```json\n{"findings":[{"task":"T1","verdict":"change","title":"Build vowel cards","source":1,"reason":"Shorter"},{"task":"T2","verdict":"agree"},{"task":null,"verdict":"add","title":"Ask grandmother","source":3,"reason":"Missing"}]}\n```' })
  let [checks, two] = (await open()).reviews
  assert.deepEqual([checks!.data.author, two!.data.author], ['Offline checks', 'Reviewer two'], 'in the order they were made, even within one millisecond')
  const [f1, , f3] = two!.data.findings
  await ask('review.settle', { projectId, reviewId: two!.id, version: 1, planVersion: 1, approve: [f1!.id, f3!.id], dismiss: [] })
  const drop = checks!.data.findings
  await assert.rejects(ask('review.settle', { projectId, reviewId: checks!.id, version: 1, planVersion: 1, approve: [drop[1]!.id], dismiss: [] }), { code: 'conflict' }, 'a stale plan is refused')
  await ask('review.settle', { projectId, reviewId: checks!.id, version: 1, planVersion: 2, approve: [drop[1]!.id], dismiss: [drop[2]!.id] })
  const plan = (await open()).plans[0]!
  assert.deepEqual(plan.data.items.map(i => [i.title, i.state]), [['Build vowel cards', 'open'], ['Add advertising', 'declined'], ['Hire a designer', 'open'], ['Build the flashcards for vowels', 'open'], ['Ask grandmother', 'open']])
  await assert.rejects(ask('plan.accept', { projectId, planId, version: plan.version, picks: [{ itemId: plan.data.items[1]!.id, title: 'x' }] }), { code: 'conflict' }, 'a declined task cannot be accepted')

  await ask('review.add', { projectId, planId, itemId: plan.data.items[2]!.id, verdict: 'drop', reason: 'No budget' })
  ;[checks] = (await open()).reviews.slice(-1)
  await ask('plan.accept', { projectId, planId, version: plan.version, picks: [{ itemId: plan.data.items[2]!.id, title: 'Hire a designer' }] })
  await assert.rejects(ask('review.settle', { projectId, reviewId: checks!.id, version: 1, planVersion: plan.version + 1, approve: [checks!.data.findings[0]!.id], dismiss: [] }), { code: 'conflict' }, 'an accepted task is beyond the plan')
  assert.equal((await open()).reviews.at(-1)!.data.findings[0]!.state, 'open')
  for (const text of ['{}', '{"findings":[{"task":"T9","verdict":"drop"}]}', '{"findings":[{"task":"T1","verdict":"maybe"}]}', '{"findings":[{"task":"T1","verdict":"change"}]}'])
    await assert.rejects(ask('review.import', { projectId, planId, author: 'R', text }), { code: 'invalid' }, text)
  await restoredElsewhere(on, ask, projectId)
})

test('Pulse runs once, can be undone and stopped, and stays off in a restored copy', async () => {
  const { on, ask } = await setUp()
  const { projectId } = await ask('note.add', { title: 'P', text: 'x' })
  const open = () => ask('project.open', { projectId })
  const { taskId } = await ask('task.add', { projectId, title: 'Record vowels' })
  const other = (await ask('task.add', { projectId, title: 'Other' })).taskId
  await ask('rule.add', { projectId, taskId, addTitle: 'Listen to {task}', limit: 1 })
  assert.equal((await ask('task.move', { projectId, taskId: other, version: 1, status: 'done' })).ran, 0, 'only the chosen task sets it off')
  assert.equal((await ask('task.move', { projectId, taskId, version: 1, status: 'done' })).ran, 1)
  assert.equal((await open()).tasks.at(-1)!.data.title, 'Listen to Record vowels')
  await ask('task.move', { projectId, taskId, version: 2, status: 'todo' })
  assert.equal((await ask('task.move', { projectId, taskId, version: 3, status: 'done' })).ran, 0, 'finishing again does not run it twice')

  const run = (await open()).runs[0]!
  await ask('run.undo', { projectId, runId: run.id })
  assert.equal((await open()).tasks.length, 2)
  await assert.rejects(ask('run.undo', { projectId, runId: run.id }), { code: 'conflict' })

  await ask('rule.add', { projectId, taskId: null, addTitle: 'Tell {task}', limit: 2 })
  const add = async () => (await ask('task.add', { projectId, title: 'T' })).taskId
  const finish = async (id: string) => (await ask('task.move', { projectId, taskId: id, version: 1, status: 'done' })).ran
  assert.equal(await finish(await add()), 1)
  const made = (await open()).tasks.at(-1)!
  await ask('task.rename', { projectId, taskId: made.id, version: 1, title: 'Mine now' })
  await assert.rejects(ask('run.undo', { projectId, runId: (await open()).runs.at(-1)!.id }), { code: 'conflict' }, 'work done since is not thrown away')

  const there = await restoredElsewhere(on, ask, projectId)
  assert.ok((await there('project.open', { projectId })).rules.every(r => !r.on))
  const t = await there('task.add', { projectId, title: 'There' })
  assert.equal((await there('task.move', { projectId, taskId: t.taskId, version: 1, status: 'done' })).ran, 0, 'a restored copy runs nothing until someone turns it on')

  assert.equal((await ask('rules.stop', {})).stopped, 2)
  assert.equal(await finish(await add()), 0)
  await ask('rule.set', { projectId, ruleId: (await open()).rules[1]!.id, on: true })
  assert.equal(await finish(await add()), 1)
  assert.equal(await finish(await add()), 0, 'the limit holds')
  await assert.rejects(ask('rule.add', { projectId, taskId: null, addTitle: 'x', limit: 1000 }), { code: 'invalid' })
})

test('a removed task leaves the board and can come back', async () => {
  const { ask } = await setUp()
  const { projectId } = await ask('note.add', { title: 'P', text: 'x' })
  const { taskId } = await ask('task.add', { projectId, title: 'T' })
  await ask('task.remove', { projectId, taskId, version: 1 })
  let v = await ask('project.open', { projectId })
  assert.deepEqual([v.tasks.length, v.removed.length, v.progress.total], [0, 1, 0])
  await assert.rejects(ask('task.move', { projectId, taskId, version: 2, status: 'done' }), { code: 'conflict' })
  await ask('task.return', { projectId, taskId })
  v = await ask('project.open', { projectId })
  assert.deepEqual([v.tasks.length, v.removed.length], [1, 0])
})

test('two apps come back as they were arranged, and a view saved before 0.4.0 still opens', async () => {
  const { ask } = await setUp()
  const { projectId } = await ask('note.add', { title: 'N', text: 'One line' })
  const old = { app: 'board', view: 'list', projectId, taskId: null, draft: { title: '', text: '' } }
  await ask('capsule.save', old as never)
  assert.deepEqual(await ask('capsule.get', {}), { ...old, beside: null, split: 50, installId: null, draftId: null, worldId: null })
  await ask('capsule.save', { ...await ask('capsule.get', {}), beside: 'atlas', split: 62 })
  const now = await ask('capsule.get', {})
  assert.deepEqual([now.app, now.beside, now.split], ['board', 'atlas', 62])
  await ask('capsule.save', { ...now, beside: 'board' })
  assert.equal((await ask('capsule.get', {})).beside, null, 'one app cannot be open twice')
  await assert.rejects(ask('capsule.save', { ...now, split: 95 }), { code: 'invalid' })
  await assert.rejects(ask('capsule.save', { ...now, beside: 'nothing' as never }), { code: 'invalid' })
})
