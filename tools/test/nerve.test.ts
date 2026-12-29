import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { recover, type Checkpoint, type Task } from '../nerve.ts'

const task = (t: Partial<Task>): Task => ({ id: 'G-1', phase: '00', title: 'T', status: 'todo', acceptance: ['a'], evidence: [], reviewed: 'none', ...t })
function repo(tasks: Task[], cp: Partial<Checkpoint> = {}) {
  const d = mkdtempSync(join(tmpdir(), 'nerve-'))
  mkdirSync(join(d, 'nerve/tasks'), { recursive: true })
  writeFileSync(join(d, 'package.json'), '{"version":"1.0.0"}')
  writeFileSync(join(d, 'nerve/checkpoint.json'), JSON.stringify({ version: '1.0.0', updated: '', next: 'G-2', verify: [], unverified: [], openQuestions: [], ...cp }))
  tasks.forEach((t, i) => writeFileSync(join(d, `nerve/tasks/${i}.json`), JSON.stringify(t)))
  const r = recover(d)
  rmSync(d, { recursive: true })
  return r
}
test('a new session recovers what is done and what comes next from the records alone', () => {
  const r = repo([task({ status: 'done', evidence: ['package.json'], reviewed: 'self' }), task({ id: 'G-2', title: 'Next' })])
  assert.deepEqual(r.problems, [])
  assert.equal(r.next?.title, 'Next')
})
test('records that claim too much are reported', () => {
  assert.match(repo([task({ status: 'done', reviewed: 'self' }), task({ id: 'G-2' })]).problems.join(), /without evidence/)
  assert.match(repo([task({ status: 'done', evidence: ['gone.ts'], reviewed: 'self' }), task({ id: 'G-2' })]).problems.join(), /does not exist/)
  assert.match(repo([task({}), task({})]).problems.join(), /used twice.*unfinished task/)
  assert.match(repo([task({ id: 'G-2' })], { version: '0.9.0' }).problems.join(), /another version/)
})
