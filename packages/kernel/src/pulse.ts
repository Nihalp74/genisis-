import { GenesisError, ruleLimit } from '@genesis/contracts'
import { cleanTitle, fresh, get, label, next, nextOrder, person, put, sameVersion, type Ctx } from './commands.ts'
import { projectOf, record } from './state.ts'

export async function addRule(c: Ctx, a: { taskId: string | null; addTitle: string; limit: number }): Promise<string> {
  person(c)
  projectOf(c.state)
  const title = cleanTitle(a.addTitle, 'The task to add'), limit = ruleLimit(a.limit)
  const cause = a.taskId === null ? 'any task' : `“${get(c, a.taskId, 'task').data.title}”`
  const rule = fresh(c, c.env.id('rule'), 'rule', { taskId: a.taskId, addTitle: title, limit })
  await record(c.state, c.env, label(c.actor), 'rule.added', `Set Pulse to add “${title}” when ${cause} is done`, [put(rule)])
  return rule.id
}
export async function removeRule(c: Ctx, ruleId: string): Promise<void> {
  person(c)
  const rule = get(c, ruleId, 'rule')
  if (rule.data.removed) return
  await record(c.state, c.env, label(c.actor), 'rule.removed', `Removed the Pulse rule that adds “${rule.data.addTitle}”`, [put(next(c, rule, { removed: true }))])
}

/** Takes back what a run added. If someone has worked on that task since, it is theirs now and stays. */
export async function undoRun(c: Ctx, runId: string): Promise<void> {
  person(c)
  const run = get(c, runId, 'run'), task = get(c, run.data.taskId, 'task')
  if (run.data.state === 'undone') throw new GenesisError('conflict', 'That run was already undone.')
  if (task.version !== 1) throw new GenesisError('conflict', `“${task.data.title}” has changed since Pulse added it. Remove the task itself if you no longer want it.`)
  await record(c.state, c.env, label(c.actor), 'pulse.undone', `Undid Pulse adding “${task.data.title}”`, [put(next(c, run, { state: 'undone' })), put(next(c, task, { removed: true }))])
}

export async function removeTask(c: Ctx, taskId: string, version: number): Promise<void> {
  person(c)
  const task = get(c, taskId, 'task')
  sameVersion(task, version)
  if (task.data.removed) return
  await record(c.state, c.env, label(c.actor), 'task.removed', `Removed “${task.data.title}”`, [put(next(c, task, { removed: true }))])
}
export async function returnTask(c: Ctx, taskId: string): Promise<void> {
  person(c)
  const task = get(c, taskId, 'task')
  if (!task.data.removed) return
  const { removed: _, ...data } = task.data
  await record(c.state, c.env, label(c.actor), 'task.returned', `Brought back “${task.data.title}”`, [put({ ...next(c, task, {}), data: { ...data, order: nextOrder(c) } })])
}
