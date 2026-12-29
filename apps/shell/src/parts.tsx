import type { ComponentChildren } from 'preact'
import { useEffect, useRef } from 'preact/hooks'
import type { TaskObject, TaskStatus } from '@genesis/contracts'
import type { Progress } from '@genesis/kernel'
import type { Shell } from './app.tsx'

const PATHS: Record<string, string> = {
  home: 'M4 11.5 12 5l8 6.5M6.5 10v9h11v-9',
  hero: 'M12 4v4M12 16v4M4 12h4M16 12h4M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z',
  board: 'M4.5 5.5h4v13h-4zM10.5 5.5h4v8h-4zM16.5 5.5h3v10h-3z',
  atlas: 'M6 7.5h.01M6 16.500h.01M18 12h.01M7.500 7.500C12 7.500 12 12 16.500 12M7.500 16.500c4.500 0 4.500-4.500 9-4.500',
  copies: 'M8.500 8.500h11v11h-11zM5 15.500H4.500v-11h11V5',
  workspace: 'M8.500 11a2.750 2.750 0 1 0 0-5.500 2.750 2.750 0 0 0 0 5.500ZM3.500 18.500c0-3 2-5 5-5s5 2 5 5M16 11.500a2.250 2.250 0 1 0-1-4.250M16 14c2.500 0 4.500 1.750 4.500 4.500',
  left: 'M19 12H5.500M11 6l-6 6 6 6', right: 'M5 12h13.500M13 6l6 6-6 6',
  up: 'M12 19V5.500M6 11l6-6 6 6',
  apps: 'M5 5h5.500v5.500H5zM13.500 5H19v5.500h-5.500zM5 13.500h5.500V19H5zM16.250 13.500v5.500M13.500 16.250H19',
  forge: 'M4.500 8h11.500c0 0 .5 3 3.500 3v1c-5 0-6 3-6 3l1.500 4H7.500l1.500-4C7 14 4.500 12.500 4.500 8Z',
  cosmos: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM5.500 16.500C3 19 3.500 20.500 6.500 19.500 11 18 18 11 19.500 6.500c1-3-.5-3.500-3-1',
  close: 'M7 7l10 10M17 7 7 17', plus: 'M12 5.500v13M5.500 12h13', down: 'M7 10l5 5 5-5', sheet: 'M7 4.500h10v15H7zM10 9h4M10 12.500h4', check: 'M6 12.500l4 4 8-9', more: 'M6 12h.01M12 12h.01M18 12h.01',
}
export const Icon = ({ name }: { name: string }) => (
  <svg class="icon" viewBox="0 0 24 24" aria-hidden="true" data-icon={name}><path d={PATHS[name] ?? ''} /></svg>
)

/** Progress as beads on a thread, one for each task. */
export function Beads({ progress: { done, total, stage } }: { progress: Progress }) {
  const words = total === 0 ? (stage === 'planned' ? 'Plan waiting for you' : 'Not planned yet') : stage === 'complete' ? `All ${total} tasks done` : `${done} of ${total} done`
  return (
    <span class="beads">
      {total > 0 && total <= 12 && <span class="thread" aria-hidden="true" style={{ '--lit': `${total < 2 ? done * 100 : Math.max(0, done - 1) / (total - 1) * 100}%` }}>{Array.from({ length: total }, (_, i) => <i key={i} class={i < done ? 'lit' : ''} />)}</span>}
      {total > 12 && <progress value={done} max={total} aria-hidden="true" />}
      <span>{words}</span>
    </span>
  )
}

/** A title with a way back to the list it was opened from. */
export const Back = ({ to, title, onClick, children }: { to: string; title: string; onClick(): void; children?: ComponentChildren }) => (
  <div class="heading back"><button type="button" class="icon-button" aria-label={to} title={to} onClick={onClick}><Icon name="left" /></button><h1>{title}</h1>{children}</div>
)

export const STATUS: Record<TaskStatus, string> = { todo: 'To do', doing: 'Doing', done: 'Done' }
export const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
export const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

export function Dialog({ title, onClose, children, side }: { title: string; onClose(): void; children: ComponentChildren; side?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current; if (d && !d.open) d.showModal(); return () => d?.close() }, [])
  return (
    <dialog ref={ref} class={side ? 'side' : ''} aria-label={title} onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
      <div class="dialog-body">
        {side && <span class="grip" aria-hidden="true" />}
        <button type="button" class="icon-button dialog-close" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        {children}
      </div>
    </dialog>
  )
}

export async function move(shell: Shell, t: TaskObject, status: TaskStatus): Promise<void> {
  if (!shell.project || t.data.status === status) return
  const { done, total } = shell.project.progress
  const last = status === 'done' && done + 1 === total
  const r = await shell.act('task.move', { projectId: t.projectId, taskId: t.id, version: t.version, status })
  if (!r) return
  if (r.ran) shell.say(`Completed, and Pulse added ${count(r.ran, 'task')}.`)
  else shell.say(status === 'done' ? (last ? 'Completed. That was the last task in this project.' : `Completed. ${done + 1} of ${total} done.`) : `Moved to ${STATUS[status]}.`)
}
