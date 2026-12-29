import test from 'node:test'
import assert from 'node:assert/strict'
import { BUNDLED, blankApp, describeChange, findProblems, latest, newDraft, revertDraft, saveDraft, type AppDef } from '../src/index.ts'

const errors = (d: unknown) => findProblems(d).filter(p => p.level === 'error').map(p => `${p.where} ${p.what}`)
test('the apps that come with Genesis are valid and ask for exactly what they use', () => {
  for (const b of [...BUNDLED.map(x => x.def), blankApp()]) assert.deepEqual(findProblems(b), [])
})
test('every problem in a definition is reported at once, with its place', () => {
  const d = { ...blankApp(), name: ' ', extra: 1, permissions: ['network'], sections: [{ id: 'a', title: 'A', items: [{ id: 'a', kind: 'script', text: 'x' }] }, { id: 'B!', title: '', from: 'files', items: [] }] }
  const all = errors(d).join('\n')
  for (const part of [/The name is empty/, /does not know: extra/, /does not offer: network/, /Section 1, item 1 uses the id “a” again/, /item 1 must be a “check”/, /Section 2 needs an id/, /Section 2 title is empty/, /only be filled from/]) assert.match(all, part)
  for (const junk of [null, 5, 'x', [], {}, { sections: [null] }, { permissions: {}, sections: [{ items: [7] }] }]) assert.ok(errors(junk).length)
})
test('an app cannot use what it does not ask for', () => {
  const d: AppDef = { ...blankApp(), addTasks: 'Add' }
  assert.match(errors(d)[0]!, /must include “tasks.add”/)
  assert.deepEqual(findProblems({ ...blankApp(), permissions: ['tasks.read'] }).map(p => p.level), ['warning'])
})
test('going back to a revision keeps everything in between', () => {
  const one = blankApp(), two: AppDef = { ...one, name: 'Trip', sections: [{ ...one.sections[0]!, items: [...one.sections[0]!.items, { id: 'item-2', kind: 'check', text: 'Passport' }] }] }
  let d = newDraft('app_1', one, 'Started', 't', 'Asha')
  d = saveDraft(d, 1, two, 't', 'Asha')
  assert.equal(latest(d).note, 'Renamed the app, added 1 item')
  assert.throws(() => saveDraft(d, 1, one, 't', 'Ravi'), { code: 'conflict' })
  assert.throws(() => saveDraft(d, 2, two, 't', 'Ravi'), { code: 'conflict' })
  d = revertDraft(d, 2, 1, 't', 'Asha')
  assert.deepEqual([d.revisions.map(r => r.n), latest(d).def, latest(d).note], [[1, 2, 3], one, 'Went back to revision 1'])
  assert.throws(() => revertDraft(d, 3, 1, 't', 'Asha'), { code: 'conflict' })
  assert.equal(describeChange(two, { ...two, sections: [{ ...two.sections[0]!, items: [...two.sections[0]!.items].reverse() }] }), 'Changed the order')
})
