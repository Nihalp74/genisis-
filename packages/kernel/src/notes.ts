import { GenesisError, checkPassages, passagesOf, type NoteData, type NotePassage, type SourceObject } from '@genesis/contracts'
import { cleanTitle, fresh, get, getSource, label, next, nextOrder, person, put, sameVersion, type Ctx } from './commands.ts'
import { projectOf, record } from './state.ts'

const lines = (body: string) => body.replace(/\r\n?/g, '\n').split('\n').map(l => l.trimEnd()).filter(l => l.trim())

/** Unchanged lines keep their id, so a task still points at the same words after an edit elsewhere in the note. */
function repassage(c: Ctx, body: string, old: NotePassage[]): NotePassage[] {
  const free = new Map<string, string[]>()
  for (const p of old) free.set(p.text, [...(free.get(p.text) ?? []), p.id])
  return checkPassages(lines(body).map(text => ({ id: free.get(text)?.shift() ?? c.env.id('pass'), text })))
}

export async function addNote(c: Ctx, a: { title: string; body: string; source: NoteData['source'] }): Promise<string> {
  person(c)
  projectOf(c.state)
  const title = cleanTitle(a.title, 'The note’s name')
  const note = fresh(c, c.env.id('note'), 'note', { title, source: a.source, passages: repassage(c, a.body, []) })
  await record(c.state, c.env, label(c.actor), 'note.added', `${a.source.kind === 'file' ? 'Imported' : 'Wrote'} the note “${title}”`, [put(note)])
  return note.id
}

export async function editNote(c: Ctx, noteId: string, expectedVersion: number, title: string, body: string): Promise<void> {
  person(c)
  const note = get(c, noteId, 'note')
  sameVersion(note, expectedVersion)
  const data = { title: cleanTitle(title, 'The note’s name'), passages: repassage(c, body, note.data.passages) }
  if (data.title === note.data.title && JSON.stringify(data.passages) === JSON.stringify(note.data.passages)) return
  await record(c.state, c.env, label(c.actor), 'note.edited', `Edited the note “${data.title}”`, [put(next(c, note, data))])
}

function passage(o: SourceObject, id: string) {
  const p = passagesOf(o).find(x => x.id === id)
  if (!p) throw new GenesisError('not-found', 'Those words are no longer in the source.')
  return p
}

/** Makes a task from chosen words, without a plan in between. */
export async function taskFromPassage(c: Ctx, sourceId: string, passageId: string, title: string): Promise<string> {
  person(c)
  const source = getSource(c, sourceId)
  passage(source, passageId)
  const t = cleanTitle(title, 'The task title')
  const task = fresh(c, c.env.id('task'), 'task', { title: t, status: 'todo', order: nextOrder(c) })
  await record(c.state, c.env, label(c.actor), 'task.added', `Added “${t}” from “${source.data.title}”`, [
    put(task), { op: 'link', edge: { id: c.env.id('edge'), projectId: c.state.id, type: 'derived_from', from: task.id, to: source.id, toVersion: source.version, locator: passageId } },
  ])
  return task.id
}

/** Relates an existing task to words that explain it. It does not claim the task came from them. */
export async function linkTask(c: Ctx, taskId: string, sourceId: string, passageId: string): Promise<void> {
  person(c)
  const task = get(c, taskId, 'task'), source = getSource(c, sourceId)
  passage(source, passageId)
  for (const e of c.state.edges.values()) if (e.from === taskId && e.to === sourceId && e.locator === passageId) throw new GenesisError('conflict', 'That task is already tied to those words.')
  await record(c.state, c.env, label(c.actor), 'task.linked', `Linked “${task.data.title}” to “${source.data.title}”`, [
    { op: 'link', edge: { id: c.env.id('edge'), projectId: c.state.id, type: 'linked_to', from: task.id, to: source.id, toVersion: source.version, locator: passageId } },
  ])
}
