import test from 'node:test'
import assert from 'node:assert/strict'
import * as k from '../src/index.ts'

const later = () => new Date(Date.now() + 60_000).toISOString()
async function project() {
  const state = k.emptyState(k.systemEnv.id('proj'))
  const c: k.Ctx = { state, env: k.systemEnv, actor: { kind: 'person', id: 'owner' } }
  await k.createProject(c, 'P')
  const conv = await k.collectConversation(c, { title: 'C', source: { kind: 'paste' }, messages: [{ speaker: 'A', text: 'We need to test' }] })
  return { c, state, conv }
}
const draft = { goal: '', items: [{ title: 'Test', messageId: null, quote: '', reason: 'r' }] }

test('an agent can propose inside its grant and do nothing else', async () => {
  const { c, state, conv } = await project()
  const agent: k.Ctx = { ...c, actor: { kind: 'agent', id: 'x', grant: { projectId: state.id, conversationId: conv, expiresAt: later() } } }
  const plan = await k.proposePlan(agent, conv, 'offline-rules', draft)
  const item = k.plansOf(state)[0]!.data.items[0]!
  const before = state.events.length
  await assert.rejects(k.acceptPlan(agent, plan, 1, [{ itemId: item.id, title: 'Test' }]), { code: 'denied' })
  await assert.rejects(k.addTask(agent, 'x'), { code: 'denied' })
  await assert.rejects(k.renameProject(agent, 'x'), { code: 'denied' })
  await assert.rejects(k.collectConversation(agent, { title: 'x', source: { kind: 'paste' }, messages: [] }), { code: 'denied' })
  const [task] = await k.acceptPlan(c, plan, 1, [{ itemId: item.id, title: 'Test' }])
  await assert.rejects(k.moveTask(agent, task!, 1, 'done'), { code: 'denied' })
  assert.equal(state.events.length, before + 1)
})

test('an agent is refused outside its conversation, project or time', async () => {
  const { c, state, conv } = await project()
  const g = { projectId: state.id, conversationId: conv, expiresAt: later() }
  for (const grant of [{ ...g, projectId: 'proj_other' }, { ...g, conversationId: 'conv_other' }, { ...g, expiresAt: '2020-01-01T00:00:00Z' }])
    await assert.rejects(k.proposePlan({ ...c, actor: { kind: 'agent', id: 'x', grant } }, conv, 'offline-rules', draft), { code: 'denied' })
})

test('replay rebuilds the same state from history alone', async () => {
  const { c, state, conv } = await project()
  const plan = await k.proposePlan(c, conv, 'manual-import', draft)
  await k.acceptPlan(c, plan, 1, [{ itemId: k.plansOf(state)[0]!.data.items[0]!.id, title: 'Renamed on accept' }])
  assert.deepEqual(await k.digests(await k.replay(state.id, state.events)), await k.digests(state))
})
