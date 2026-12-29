import { useLayoutEffect, useRef, useState } from 'preact/hooks'
import type { Shell } from '../app.tsx'
import { STATUS, count } from '../parts.tsx'

interface Line { task: string; d: string; lit: boolean }

/** The conversation on one side, the tasks on the other, and a thread for every task that came from a message. */
export function Atlas({ shell }: { shell: Shell }) {
  const p = shell.project!
  const chosen = shell.capsule.taskId
  const pick = (id: string) => shell.go({ taskId: chosen === id ? null : id })
  const box = useRef<HTMLDivElement>(null)
  const [lines, setLines] = useState<Line[]>([])
  const byMessage = new Map<string, string[]>()
  for (const t of p.traces) if (t.source) byMessage.set(t.source.message.id, [...(byMessage.get(t.source.message.id) ?? []), t.taskId])
  const chosenMessage = p.traces.find(t => t.taskId === chosen)?.source?.message.id
  const loose = p.traces.filter(t => !t.source).length

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const draw = () => {
      const r = el.getBoundingClientRect()
      const next: Line[] = []
      for (const t of p.traces) {
        const from = t.source && el.querySelector(`[data-message="${t.source.message.id}"]`), to = el.querySelector(`.atlas-tasks [data-task="${t.taskId}"]`)
        if (!from || !to || !(to as HTMLElement).offsetParent) continue
        const a = from.getBoundingClientRect(), b = to.getBoundingClientRect()
        const x1 = a.right - r.left, y1 = a.top + Math.min(a.height / 2, 40) - r.top, x2 = b.left - r.left, y2 = b.top + b.height / 2 - r.top, m = (x1 + x2) / 2
        next.push({ task: t.taskId, d: `M${x1} ${y1}C${m} ${y1} ${m} ${y2} ${x2} ${y2}`, lit: t.taskId === chosen })
      }
      setLines(next.sort((a, b) => Number(a.lit) - Number(b.lit)))
    }
    draw()
    const ro = new ResizeObserver(draw)
    ro.observe(el)
    void document.fonts?.ready.then(draw)
    return () => ro.disconnect()
  }, [p, chosen])

  useLayoutEffect(() => {
    if (!chosenMessage) return
    const el = box.current?.querySelector(`[data-message="${chosenMessage}"]`)
    const r = el?.getBoundingClientRect()
    if (r && (r.top < 60 || r.bottom > innerHeight - 90)) el!.scrollIntoView({ block: 'center' })
  }, [chosenMessage])

  const title = (id: string) => p.tasks.find(t => t.id === id)!
  const Task = ({ id }: { id: string }) => {
    const t = title(id)
    return <button type="button" data-task={id} data-status={t.data.status} aria-pressed={chosen === id} onClick={() => pick(id)}>{t.data.title}<span>{STATUS[t.data.status]}</span></button>
  }
  const chosenTrace = p.traces.find(t => t.taskId === chosen)
  return (
    <section>
      <h1>Where the work came from</h1>
      <p class="lead" aria-live="polite">{chosenTrace ? chosenTrace.source
        ? `“${title(chosen!).data.title}” came from message ${chosenTrace.source.position}, said by ${chosenTrace.source.message.speaker}.`
        : `“${title(chosen!).data.title}” has no message behind it.`
        : p.tasks.length ? `Choose a task to follow it back to the message.${loose ? ` ${count(loose, 'task')} ${loose === 1 ? 'has' : 'have'} no message.` : ''}` : 'Accept a plan in HERO, and each task will be tied to its message here.'}
        {chosen && <> <button type="button" class="link" onClick={() => shell.go({ app: 'board' })}>Open on the board</button></>}</p>
      <div class="atlas" ref={box}>
        <svg aria-hidden="true">{lines.map(l => <path key={l.task} d={l.d} class={l.lit ? 'lit' : chosen ? 'dim' : ''} />)}</svg>
        <div class="atlas-talk">
          {p.conversations.map(c => (
            <div key={c.id}>
              <h2>{c.data.title}</h2>
              {c.data.source.kind === 'sample' && <p class="quiet">Sample conversation, made up for trying Genesis.</p>}
              <ol class="messages">{c.data.messages.map(m => (
                <li key={m.id} data-message={m.id} class={`${byMessage.has(m.id) ? 'tied' : ''}${m.id === chosenMessage ? ' lit' : ''}`}>
                  <b>{m.speaker}</b><p>{m.text}</p>
                  {byMessage.has(m.id) && <div class="inline-tasks">{byMessage.get(m.id)!.map(id => <Task key={id} id={id} />)}</div>}
                </li>
              ))}</ol>
            </div>
          ))}
        </div>
        <div class="atlas-tasks">{p.tasks.length > 0 && <h2>Tasks</h2>}{p.tasks.map(t => <Task key={t.id} id={t.id} />)}</div>
      </div>
    </section>
  )
}
