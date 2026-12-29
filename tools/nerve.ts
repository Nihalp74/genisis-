/** NERVE: task records and session recovery. Anyone who picks this work up starts with `npm run nerve`. */
import { existsSync, globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

export interface Task { id: string; phase: string; title: string; status: 'done' | 'active' | 'todo' | 'blocked'; acceptance: string[]; evidence: string[]; reviewed: 'self' | 'independent' | 'none'; blockedBy?: string }
export interface Checkpoint { version: string; updated: string; next: string; verify: string[]; unverified: string[]; openQuestions: string[] }
export interface Recovery { checkpoint: Checkpoint; tasks: Task[]; next: Task | undefined; problems: string[] }

export function recover(root: string): Recovery {
  const read = <T>(f: string) => JSON.parse(readFileSync(join(root, f), 'utf8')) as T
  const problems: string[] = []
  const checkpoint = read<Checkpoint>('nerve/checkpoint.json')
  const tasks = globSync('nerve/tasks/*.json', { cwd: root }).sort().map(f => read<Task>(f))
  const ids = new Set<string>()
  for (const t of tasks) {
    if (ids.has(t.id)) problems.push(`${t.id} is used twice`)
    ids.add(t.id)
    if (!t.acceptance?.length) problems.push(`${t.id} has no acceptance criteria`)
    if (t.status === 'done' && !t.evidence.length) problems.push(`${t.id} is marked done without evidence`)
    if (t.status === 'done' && t.reviewed === 'none') problems.push(`${t.id} is marked done without a review`)
    if (t.status === 'blocked' && !t.blockedBy) problems.push(`${t.id} does not say what blocks it`)
    for (const e of t.evidence) if (!existsSync(join(root, e))) problems.push(`${t.id} cites ${e}, which does not exist`)
  }
  if (read<{ version: string }>('package.json').version !== checkpoint.version) problems.push('The checkpoint is for another version')
  const next = tasks.find(t => t.id === checkpoint.next)
  if (!next || next.status === 'done') problems.push('The checkpoint does not name an unfinished task to do next')
  return { checkpoint, tasks, next, problems }
}

if (import.meta.main ?? process.argv[1]?.endsWith('nerve.ts')) {
  const r = recover('.')
  if (process.argv[2] === 'status') {
    for (const t of r.tasks) console.log(`${t.status.padEnd(8)}${t.id}  ${t.title}`)
    console.log(`\nNext: ${r.next?.id} ${r.next?.title}\nVerify first: ${r.checkpoint.verify.join(' && ')}`)
    for (const [k, v] of [['Not verified', r.checkpoint.unverified], ['Open questions', r.checkpoint.openQuestions]] as const) for (const x of v) console.log(`${k}: ${x}`)
  }
  if (r.problems.length) { console.error(r.problems.join('\n')); process.exit(1) }
  if (process.argv[2] !== 'status') console.log('NERVE records agree with the repository')
}
