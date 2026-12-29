import type { AppDef, AppRun } from '@genesis/forge'
import { itemsOf } from '@genesis/forge'
import { when } from '../parts.tsx'

export type Filled = Pick<AppRun, 'ticks' | 'answers' | 'sent'>
interface Props { def: AppDef; run: Filled; tasks: { id: string; title: string }[] | null; disabled?: boolean; onChange(next: Filled): void; onSend?: (() => void) | undefined; cannotSend?: string }

/** Draws an app from its description. The preview in FORGE and the installed app use this same view. */
export function AppView({ def, run, tasks, disabled, onChange, onSend, cannotSend }: Props) {
  const tick = (id: string) => onChange({ ...run, ticks: run.ticks.includes(id) ? run.ticks.filter(t => t !== id) : [...run.ticks, id] })
  const Check = ({ id, text }: { id: string; text: string }) => (
    <li><label class="tickline"><input type="checkbox" checked={run.ticks.includes(id)} disabled={disabled} onChange={() => tick(id)} /><span>{text}{run.sent.includes(id) && <span class="quiet"> On the board</span>}</span></label></li>
  )
  const left = itemsOf(def).filter(i => i.kind === 'check' && !run.ticks.includes(i.id) && !run.sent.includes(i.id)).length
  return (
    <div class="appview">
      {def.about && <p class="lead">{def.about}</p>}
      {def.sections.map(s => (
        <section key={s.id} aria-label={s.title}>
          <h3>{s.title}</h3>
          {s.from === 'open-tasks' ? (tasks === null ? <p class="quiet">Choose a project to see its open tasks.</p> : tasks.length === 0 ? <p class="quiet">This project has no open tasks.</p> : <ul>{tasks.map(t => <Check key={t.id} id={t.id} text={t.title} />)}</ul>)
            : <ul>{s.items.map(i => i.kind === 'check' ? <Check key={i.id} id={i.id} text={i.text} />
              : <li key={i.id}><label class="field">{i.text}<textarea rows={2} maxLength={5000} disabled={disabled} value={run.answers[i.id] ?? ''} onInput={e => onChange({ ...run, answers: { ...run.answers, [i.id]: e.currentTarget.value } })} /></label></li>)}</ul>}
        </section>
      ))}
      {def.addTasks !== undefined && <p class="actions"><button type="button" disabled={disabled || !onSend || !left} onClick={onSend}>{def.addTasks}</button>{cannotSend && <span class="quiet">{cannotSend}</span>}</p>}
    </div>
  )
}

export const PastRun = ({ def, run }: { def: AppDef; run: AppRun }) => {
  const items = itemsOf(def), done = items.filter(i => run.ticks.includes(i.id)).length, all = items.filter(i => i.kind === 'check').length
  return <li><div><p>{when(run.finishedAt!)}{all > 0 && <span class="quiet"> {done} of {all} steps ticked</span>}</p>{items.filter(i => run.answers[i.id]).map(i => <p key={i.id}><span class="quiet">{i.text}</span> {run.answers[i.id]}</p>)}</div></li>
}
