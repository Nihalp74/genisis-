import { useEffect, useState } from 'preact/hooks'
import { TASK_STATUSES, type TaskObject, type TaskStatus } from '@genesis/contracts'
import type { Trace } from '@genesis/atlas'
import type { Shell } from '../app.tsx'
import { Dialog, Icon, STATUS, count, move, when } from '../parts.tsx'

const VIEWS = [['list', 'List'], ['kanban', 'Kanban'], ['history', 'History']] as const

export function Board({ shell }: { shell: Shell }) {
  const { project, capsule, go } = shell
  const p = project!
  const [settings, setSettings] = useState(false)
  const task = p.tasks.find(t => t.id === capsule.taskId)
  const traces = new Map(p.traces.map(t => [t.taskId, t]))
  return (
    <section>
      <div class="heading">
        <h1>{p.title}</h1>
        <div class="tabs" role="group" aria-label="View">{VIEWS.map(([v, name]) => <button key={v} type="button" aria-pressed={capsule.view === v} onClick={() => go({ view: v })}>{name}</button>)}</div>
        {shell.canWrite && <button type="button" class="icon-button" aria-label="Project settings" onClick={() => setSettings(true)}><Icon name="more" /></button>}
      </div>
      {capsule.view === 'history' ? <History shell={shell} /> : <>
        {p.tasks.length === 0 && <p class="lead">No tasks yet. <button type="button" class="link" onClick={() => go({ app: 'hero' })}>{p.plans.length ? 'Review the plan in HERO' : 'Plan the conversation in HERO'}</button> or add one below.</p>}
        {p.tasks.length > 0 && (capsule.view === 'list' ? <List shell={shell} traces={traces} /> : <Kanban shell={shell} traces={traces} />)}
        {shell.canWrite && <AddTask shell={shell} />}
      </>}
      {task && <TaskPanel key={task.id} shell={shell} task={task} trace={traces.get(task.id)} />}
      {settings && <Settings shell={shell} onClose={() => setSettings(false)} />}
    </section>
  )
}

const Origin = ({ trace }: { trace: Trace | undefined }) => <span class="origin">{trace?.source ? <><b>{trace.source.message.speaker}</b> {trace.plan?.item.quote || trace.source.message.text}</> : trace?.plan ? 'From a plan, with no message named' : 'Added by hand'}</span>

function List({ shell, traces }: { shell: Shell; traces: Map<string, Trace> }) {
  return (
    <ul class="list">
      {shell.project!.tasks.map(t => (
        <li key={t.id} data-status={t.data.status}>
          <button type="button" class="tick" disabled={shell.busy || shell.offline || !shell.canWrite} aria-label={t.data.status === 'done' ? `Reopen ${t.data.title}` : `Mark ${t.data.title} done`} onClick={() => move(shell, t, t.data.status === 'done' ? 'todo' : 'done')}><Icon name="check" /></button>
          <button type="button" class="open" onClick={() => shell.go({ taskId: t.id })}><span class="title">{t.data.title}</span><Origin trace={traces.get(t.id)} /></button>
          <span class="state">{STATUS[t.data.status]}</span>
        </li>
      ))}
    </ul>
  )
}

function Kanban({ shell, traces }: { shell: Shell; traces: Map<string, Trace> }) {
  const [over, setOver] = useState<TaskStatus | null>(null)
  const tasks = shell.project!.tasks
  const off = shell.busy || shell.offline || !shell.canWrite
  return (
    <div class="kanban">
      {TASK_STATUSES.map(s => {
        const mine = tasks.filter(t => t.data.status === s)
        return (
          <section key={s} data-status={s} class={over === s ? 'over' : ''} aria-label={STATUS[s]}
            onDragOver={e => { e.preventDefault(); setOver(s) }} onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null) }}
            onDrop={e => { e.preventDefault(); setOver(null); const t = tasks.find(x => x.id === e.dataTransfer?.getData('text/plain')); if (t && !off) void move(shell, t, s) }}>
            <h2>{STATUS[s]} <span>{mine.length}</span></h2>
            {mine.map(t => (
              <article key={t.id} draggable={!off} onDragStart={e => e.dataTransfer?.setData('text/plain', t.id)}>
                <button type="button" class="open" onClick={() => shell.go({ taskId: t.id })}><span class="title">{t.data.title}</span><Origin trace={traces.get(t.id)} /></button>
                <p class="moves">{TASK_STATUSES.filter(x => x !== s).map(x => <button key={x} type="button" disabled={off} aria-label={`Move ${t.data.title} to ${STATUS[x]}`} onClick={() => move(shell, t, x)}>{STATUS[x]}</button>)}</p>
              </article>
            ))}
          </section>
        )
      })}
    </div>
  )
}

function AddTask({ shell }: { shell: Shell }) {
  const [title, setTitle] = useState('')
  return (
    <form class="add" onSubmit={async e => { e.preventDefault(); if (title.trim() && await shell.act('task.add', { projectId: shell.project!.id, title }, 'Task added.')) setTitle('') }}>
      <input value={title} maxLength={200} aria-label="New task" placeholder="Add a task by hand" onInput={e => setTitle(e.currentTarget.value)} />
      <button disabled={shell.busy || shell.offline || !shell.canWrite || !title.trim()}>Add task</button>
    </form>
  )
}

function TaskPanel({ shell, task, trace }: { shell: Shell; task: TaskObject; trace: Trace | undefined }) {
  const [title, setTitle] = useState(task.data.title)
  useEffect(() => setTitle(task.data.title), [task.data.title])
  const close = () => shell.go({ taskId: null })
  const off = shell.busy || shell.offline || !shell.canWrite
  const changed = title.trim() !== task.data.title
  return (
    <Dialog title="Task" side onClose={close}>
      <form class="edit" onSubmit={e => { e.preventDefault(); void shell.act('task.rename', { projectId: task.projectId, taskId: task.id, version: task.version, title }, 'Task renamed.') }}>
        <label class="field">Task<textarea class="title" rows={2} maxLength={200} value={title} onInput={e => setTitle(e.currentTarget.value)} /></label>
        {changed && <button disabled={off || !title.trim()}>Save name</button>}
      </form>
      <div class="tabs" role="group" aria-label="Status">{TASK_STATUSES.map(s => <button key={s} type="button" disabled={off} aria-pressed={task.data.status === s} onClick={() => move(shell, task, s)}>{STATUS[s]}</button>)}</div>
      <h2>Where it came from</h2>
      {trace?.source ? <>
        <blockquote class="source"><b>{trace.source.message.speaker}</b> {trace.source.message.text}</blockquote>
        <p class="quiet">Message {trace.source.position} of “{trace.source.conversationTitle}”{trace.source.message.sentAt && `, sent ${trace.source.message.sentAt}`}. {trace.plan?.item.reason}.</p>
        <button type="button" onClick={() => shell.go({ app: 'atlas' })}>Show in Atlas</button>
      </> : <p>{trace?.plan ? 'It was in a plan you accepted, but the plan named no message.' : 'You added this one by hand.'}</p>}
    </Dialog>
  )
}

function History({ shell }: { shell: Shell }) {
  const h = [...shell.project!.history].reverse()
  return <>
    <p class="quiet">{count(h.length, 'step')}, newest first.</p>
    <ol class="history">{h.map(e => <li key={e.id}><span>{e.summary}</span><span class="quiet">{e.by}, {when(e.at)}</span></li>)}</ol>
  </>
}

function Settings({ shell, onClose }: { shell: Shell; onClose(): void }) {
  const p = shell.project!
  const [title, setTitle] = useState(p.title)
  const [confirm, setConfirm] = useState('')
  const off = shell.busy || shell.offline || !shell.canWrite
  return (
    <Dialog title="Project settings" onClose={onClose}>
      <h2>Project settings</h2>
      <form onSubmit={async e => { e.preventDefault(); if (await shell.act('project.rename', { projectId: p.id, title }, 'Project renamed.') !== undefined) onClose() }}>
        <label class="field">Name<input value={title} maxLength={200} onInput={e => setTitle(e.currentTarget.value)} /></label>
        <button disabled={off || !title.trim() || title.trim() === p.title}>Rename project</button>
      </form>
      {shell.workspace.role === 'owner' && <><h2>Delete this project</h2>
      <p>This removes its conversation, tasks and history from this workspace and its backups. Copies you saved are not affected. There is no undo.</p>
      <label class="field">Type “{p.title}” to confirm<input value={confirm} onInput={e => setConfirm(e.currentTarget.value)} /></label>
      <button type="button" class="danger" disabled={off || confirm !== p.title} onClick={async () => {
        if (await shell.act('project.delete', { projectId: p.id, confirmTitle: confirm }, 'Project deleted.') !== undefined) shell.go({ app: 'home', projectId: null, taskId: null })
      }}>Delete project</button></>}
    </Dialog>
  )
}
