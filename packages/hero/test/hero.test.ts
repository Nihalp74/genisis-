import test from 'node:test'
import assert from 'node:assert/strict'
import { SAMPLE_CONVERSATION, handoffPrompt, parseConversation, planFromRules, readHandoff } from '../src/index.ts'

const withIds = (raw: string) => parseConversation(raw).map((m, i) => ({ ...m, id: `msg_${i}` }))
const titles = (raw: string) => planFromRules(withIds(raw)).items.map(i => i.title)

test('the sample gives four tasks, skipping the question and the refusal', () => {
  const d = planFromRules(withIds(SAMPLE_CONVERSATION))
  assert.deepEqual(d.items.map(i => i.title), [
    'Build flashcards for the vowels, starting with അ and ആ', 'Add a sound clip to every card',
    'Make a ten-minute daily lesson that works offline', 'Collect fifty household words from your grandmother'])
  assert.match(d.goal, /learn to read Malayalam/)
})
test('refusals, questions and small talk are not tasks', () => {
  assert.deepEqual(titles("A: We should not add ads.\nB: Let's not do that.\nA: Should we add ads?\nB: I like it.\nA: We don't need to test that"), [])
})
test('plain notes, bullets and instructions', () => {
  assert.deepEqual(titles('- Book the hall\n- Todo: call Ravi\n- the hall is big'), ['Book the hall', 'Call Ravi'])
})
test('reads WhatsApp exports in both layouts and joins wrapped lines', () => {
  const a = parseConversation('29/12/26, 9:48 am - Messages are end-to-end encrypted.\n29/12/26, 9:49 am - Meera K: Hello\nsecond line\n29/12/26, 9:50 am - +91 98: Hi')
  assert.deepEqual(a.slice(0, 1), [{ speaker: 'Meera K', text: 'Hello\nsecond line', sentAt: '29/12/26, 9:49 am' }])
  const b = parseConversation('\u200e[29/12/26, 9:48:12\u202fAM] മീര: നമസ്കാരം')
  assert.deepEqual(b, [{ speaker: 'മീര', text: 'നമസ്കാരം', sentAt: '29/12/26, 9:48:12\u202fAM' }])
})
test('text without speakers becomes paragraphs, and headings are not speakers', () => {
  assert.deepEqual(parseConversation('One\nstill one\n\nTwo').map(m => m.text), ['One\nstill one', 'Two'])
  assert.equal(parseConversation('Todo: buy rice')[0]!.speaker, 'Unnamed')
  assert.equal(parseConversation('see https://example.com')[0]!.speaker, 'Unnamed')
  assert.deepEqual(parseConversation(' \n '), [])
})
test('a pasted plan is checked against the conversation', () => {
  const m = withIds('A: one\nB: two')
  assert.match(handoffPrompt(m), /\[2\] B: two/)
  const d = readHandoff('Sure!\n```json\n{"goal":"g","tasks":[{"title":"Do it","source":2},{"title":"Extra","source":null}]}\n```', m)
  assert.deepEqual(d.items.map(i => [i.title, i.messageId, i.quote]), [['Do it', 'msg_1', 'two'], ['Extra', null, '']])
  for (const s of ['no json', '{"tasks":[]}', '{"tasks":[{"title":"x","source":9}]}', '{"tasks":[{"source":1}]}', '{"tasks":[null]}']) assert.throws(() => readHandoff(s, m), { name: 'GenesisError' })
})
