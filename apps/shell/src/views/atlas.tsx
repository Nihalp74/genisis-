import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import { passagesOf, type NoteObject, type Passage, type SourceObject } from '@genesis/contracts'
import type { Shell } from '../app.tsx'
import { Dialog, STATUS, count } from '../parts.tsx'

interface Line { key: string; d: string; lit: boolean; link: boolean }

/** Sources on one side, tasks on the other, and a thread for every tie between them. */
export function Atlas({ shell }: { shell: Shell }) {
  const p = shell.project!
  const chosen = shell.capsule.taskId
  const pick = (id: string) => shell.go({ taskId: chosen === id ? null : id })
  const box = useRef<HTMLDivElement>(null)
  const [lines, setLines] = useState<Line[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<NoteObject | null>(null)
  const sources: SourceObject[] = [...p.conversations, ...p.notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const ties = p.traces.flatMap(t => [...(t.source ? [{ task: t.taskId, at: t.source, link: false }] : []), ...t.links.map(at => ({ task: t.taskId, at, link: true }))])
  const tied = new Map<string, string[]>()
  for (const t of ties) if (!t.at.gone) tied.set(t.at.passage.id, [...(tied.get(t.at.passage.id) ?? []), t.task])
  const trace = p.traces.find(t => t.taskId === chosen)
  const lit = new Set(ties.filter(t => t.task === chosen && !t.at.gone).map(t => t.at.passage.id))
  const first = trace?.source && !trace.source.gone ? trace.source.passage.id : undefined
  const loose = p.traces.filter(t => !t.source && !t.links.length).length

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const draw = () => {
      const r = el.getBoundingClientRect(), next: Line[] = []
      for (const t of ties) {
        const from = !t.at.gone && el.querySelector(`[data-passage="${t.at.passage.id}"]`), to = el.querySelector(`.atlas-tasks [data-task="${t.task}"]`)
        if (!from || !to || !(to as HTMLElement).offsetParent) continue
        const a = from.getBoundingClientRect(), b = to.getBoundingClientRect()
        const x1 = a.right - r.left, y1 = a.top + Math.min(a.height / 2, 40) - r.top, x2 = b.left - r.left, y2 = b.top + b.height / 2 - r.top, m = (x1 + x2) / 2
        next.push({ key: `${t.task}${t.at.passage.id}`, d: `M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`, lit: t.task === chosen, link: t.link })
      }
      setLines(next.sort((a, b) => Number(a.lit) - Number(b.lit)))
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(el)
    void document.fonts?.ready.then(draw)
    return () => ro.disconnect()
  }, [p, chosen, open])

  useLayoutEffect(() => {
    if (!first) return
    const el = box.current?.querySelector(`[data-passage="${first}"]`), r = el?.getBoundingClientRect()
    if (r && (r.top < 60 || r.bottom > innerHeight - 90)) el!.scrollIntoView({ block: 'center' })
  }, [first])

  const Task = ({ id }: { id: string }) => {
    const t = p.tasks.find(x => x.id === id)
    return t ? <button type="button" data-task={id} data-status={t.data.status} aria-pressed={chosen === id} onClick={() => pick(id)}>{t.data.title}<span>{STATUS[t.data.status]}</span></button> : null
  }
  const title = trace && p.tasks.find(t => t.id === chosen)?.data.title
  const s = trace?.source
  return (
    <section>
      <div class="heading"><h1>Where the work came from</h1>{shell.canWrite && <button type="button" onClick={() => shell.go({ app: 'collect' })}>Add a conversation or note</button>}</div>
      <p class="lead" aria-live="polite">{title ? s
        ? s.gone ? `“${title}” came from line ${s.position} of “${s.title}”, which then said “${s.passage.text}”. The note has changed since.`
          : s.kind === 'conversation' ? `“${title}” came from message ${s.position}, said by ${s.passage.speaker}.` : `“${title}” came from line ${s.position} of “${s.title}”.`
        : `“${title}” ${trace?.links.length ? 'was added by hand and tied to these words later.' : 'has no source.'}`
        : p.tasks.length ? `Choose a task to follow it back to its source.${loose ? ` ${count(loose, 'task')} ${loose === 1 ? 'has' : 'have'} none.` : ''}` : 'Accept a plan in HERO, or choose any words below to make a task from them.'}
        {title && <> <button type="button" class="link" onClick={() => shell.go({ app: 'board' })}>Open on the board</button></>}</p>
      <div class="atlas" ref={box}>
        <svg aria-hidden="true">{lines.map(l => <path key={l.key} d={l.d} class={`${l.lit ? 'lit' : chosen ? 'dim' : ''}${l.link ? ' tie' : ''}`} />)}</svg>
        <div class="atlas-talk">
          {sources.map(c => (
            <div key={c.id}>
              <div class="heading"><h2>{c.data.title}</h2>{c.kind === 'note' && shell.canWrite && <button type="button" onClick={() => setEditing(c)}>Edit note</button>}</div>
              {c.kind === 'conversation' && c.data.source.kind === 'sample' && <p class="quiet">Sample conversation, made up for trying Genesis.</p>}
              <ol class={`messages ${c.kind}`}>{passagesOf(c).map(m => (
                <li key={m.id} data-passage={m.id} class={`${tied.has(m.id) ? 'tied' : ''}${lit.has(m.id) ? ' lit' : ''}`}>
                  {m.speaker && <b>{m.speaker}</b>}<p>{m.text}</p>
                  {tied.has(m.id) && <div class="inline-tasks">{tied.get(m.id)!.map(id => <Task key={id} id={id} />)}</div>}
                  {shell.canWrite && (open === m.id ? <Use shell={shell} source={c} passage={m} taken={tied.get(m.id) ?? []} onDone={() => setOpen(null)} />
                    : <button type="button" class="link use" aria-label={`Use: ${m.text.slice(0, 80)}`} onClick={() => setOpen(m.id)}>Use for a task</button>)}
                </li>
              ))}</ol>
            </div>
          ))}
        </div>
        <div class="atlas-tasks">{p.tasks.length > 0 && <h2>Tasks</h2>}{p.tasks.map(t => <Task key={t.id} id={t.id} />)}</div>
      </div>
      {editing && <EditNote shell={shell} note={editing} onClose={() => setEditing(null)} />}
    </section>
  )
}

/** Makes a task from chosen words, or ties an existing one to them. */
function Use({ shell, source, passage, taken, onDone }: { shell: Shell; source: SourceObject; passage: Passage; taken: string[]; onDone(): void }) {
  const [title, setTitle] = useState(passage.text.replace(/^[-*•#\s]+/, '').replace(/\s+/g, ' ').slice(0, 200))
  const [task, setTask] = useState('')
  const off = shell.busy || shell.offline
  const at = { projectId: shell.project!.id, sourceId: source.id, passageId: passage.id }
  const rest = shell.project!.tasks.filter(t => !taken.includes(t.id))
  return (
    <div class="use-form">
      <form class="add" onSubmit={async e => { e.preventDefault(); const r = await shell.act('passage.task', { ...at, title }, 'Task made.'); if (r) { onDone(); shell.go({ taskId: r.taskId }) } }}>
        <input value={title} maxLength={200} aria-label="Title of the new task" onInput={e => setTitle(e.currentTarget.value)} /><button class="primary" disabled={off || !title.trim()}>Make a task</button>
      </form>
      {rest.length > 0 && <form class="add" onSubmit={async e => { e.preventDefault(); if (await shell.act('passage.link', { ...at, taskId: task }, 'Task tied to these words.') !== undefined) { onDone(); shell.go({ taskId: task }) } }}>
        <select value={task} aria-label="Existing task" onChange={e => setTask(e.currentTarget.value)}><option value="">Or choose an existing task</option>{rest.map(t => <option key={t.id} value={t.id}>{t.data.title}</option>)}</select><button disabled={off || !task}>Tie it</button>
      </form>}
      <button type="button" class="link" onClick={onDone}>Cancel</button>
    </div>
  )
}

function EditNote({ shell, note, onClose }: { shell: Shell; note: NoteObject; onClose(): void }) {
  const [title, setTitle] = useState(note.data.title)
  const [body, setBody] = useState(note.data.passages.map(p => p.text).join('\n'))
  return (
    <Dialog title="Edit note" onClose={onClose}>
      <h2>Edit note</h2>
      <form onSubmit={async e => { e.preventDefault(); if (await shell.act('note.edit', { projectId: note.projectId, noteId: note.id, version: note.version, title, text: body }, 'Note saved.') !== undefined) onClose() }}>
        <label class="field">Name<input value={title} maxLength={200} onInput={e => setTitle(e.currentTarget.value)} /></label>
        <label class="field">Note<textarea rows={12} value={body} onInput={e => setBody(e.currentTarget.value)} /></label>
        <p class="quiet">Tasks keep the words they came from, even if you change or delete that line.</p>
        <button class="primary" disabled={shell.busy || shell.offline || !title.trim() || !body.trim()}>Save note</button>
      </form>
    </Dialog>
  )
}
