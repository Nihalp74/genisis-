import { useEffect, useState } from 'preact/hooks'
import { TASK_STATUSES, type TaskObject, type TaskStatus } from '@genesis/contracts'
import type { Trace } from '@genesis/atlas'
import type { Shell } from '../app.tsx'
import { Dialog, Icon, STATUS, count, move, when } from '../parts.tsx'

const VIEWS = [['list', 'List'], ['kanban', 'Kanban'], ['pulse', 'Pulse'], ['history', 'History']] as const

export function Board({ shell }: { shell: Shell }) {
  const { project, capsule, go } = shell
  const p = project!
  const [settings, setSettings] = useState(false)
  const task = p.tasks.find(t => t.id === capsule.taskId)
  // Next to another app, choosing a task there marks it here. Its details open only from this board.
  const [opened, setOpened] = useState(false)
  const show = (id: string) => { setOpened(true); go({ taskId: id }) }
  const close = () => { setOpened(false); if (!shell.split) go({ taskId: null }) }
  useEffect(() => { if (shell.split) document.querySelector('[data-chosen]')?.scrollIntoView({ block: 'nearest' }) }, [shell.split, capsule.taskId])
  const traces = new Map(p.traces.map(t => [t.taskId, t]))
  return (
    <section>
      <div class="heading">
        <h1 class="sr">{p.title}</h1>
        <div class="tabs" role="group" aria-label="View">{VIEWS.map(([v, name]) => <button key={v} type="button" aria-pressed={capsule.view === v} onClick={() => go({ view: v })}>{name}</button>)}</div>
        {shell.canWrite && <button type="button" class="icon-button" aria-label="Project settings" onClick={() => setSettings(true)}><Icon name="more" /></button>}
      </div>
      {capsule.view === 'history' ? <History shell={shell} /> : capsule.view === 'pulse' ? <Pulse shell={shell} /> : <>
        {p.tasks.length === 0 && <p class="lead">No tasks yet. <button type="button" class="link" onClick={() => go({ app: 'hero' })}>{p.plans.length ? 'Review the plan in HERO' : 'Make a plan in HERO'}</button> or add one below.</p>}
        {p.tasks.length > 0 && (capsule.view === 'list' ? <List shell={shell} traces={traces} show={show} /> : <Kanban shell={shell} traces={traces} show={show} />)}
        {shell.canWrite && <AddTask shell={shell} />}
        {p.removed.length > 0 && <details class="more"><summary>Removed tasks ({p.removed.length})</summary><ul class="rows">{p.removed.map(t => <li key={t.id}><span>{t.data.title}</span><button type="button" disabled={shell.busy || shell.offline || !shell.canWrite} aria-label={`Bring back ${t.data.title}`} onClick={() => shell.act('task.return', { projectId: p.id, taskId: t.id }, 'Task brought back.')}>Bring back</button></li>)}</ul></details>}
      </>}
      {task && (opened || !shell.split) && <TaskPanel key={task.id} shell={shell} close={close} task={task} trace={traces.get(task.id)} />}
      {settings && <Settings shell={shell} onClose={() => setSettings(false)} />}
    </section>
  )
}

/** Tasks Pulse added before 0.5.0 do not say so themselves, but its record of runs does. */
const maker = (p: Shell['project'], t: TaskObject) => t.data.madeBy ?? (p?.runs.some(r => r.data.taskId === t.id) ? 'Pulse' : undefined)
const Origin = ({ trace, by }: { trace: Trace | undefined; by: string | undefined }) => <span class="origin">{trace?.source ? <><b>{trace.source.passage.speaker ?? trace.source.title}</b> {trace.plan?.item.quote || trace.source.passage.text}</> : trace?.plan ? 'From a plan, with no message named' : by ? `Added by ${by}` : 'Added by hand'}</span>

function List({ shell, traces, show }: { shell: Shell; traces: Map<string, Trace>; show(id: string): void }) {
  return (
    <ul class="list">
      {shell.project!.tasks.map(t => (
        <li key={t.id} data-status={t.data.status} data-chosen={shell.split && shell.capsule.taskId === t.id ? '' : undefined}>
          <button type="button" class="tick" disabled={shell.busy || shell.offline || !shell.canWrite} aria-label={t.data.status === 'done' ? `Reopen ${t.data.title}` : `Mark ${t.data.title} done`} onClick={() => move(shell, t, t.data.status === 'done' ? 'todo' : 'done')}><Icon name="check" /></button>
          <button type="button" class="open" onClick={() => show(t.id)}><span class="title">{t.data.title}</span><Origin trace={traces.get(t.id)} by={maker(shell.project, t)} /></button>
          <span class="state">{STATUS[t.data.status]}</span>
        </li>
      ))}
    </ul>
  )
}

function Kanban({ shell, traces, show }: { shell: Shell; traces: Map<string, Trace>; show(id: string): void }) {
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
              <article key={t.id} data-chosen={shell.split && shell.capsule.taskId === t.id ? '' : undefined} draggable={!off} onDragStart={e => e.dataTransfer?.setData('text/plain', t.id)}>
                <button type="button" class="open" onClick={() => show(t.id)}><span class="title">{t.data.title}</span><Origin trace={traces.get(t.id)} by={maker(shell.project, t)} /></button>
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
      <input value={title} maxLength={200} aria-label="New task" placeholder="Add a task" onInput={e => setTitle(e.currentTarget.value)} />
      <button disabled={shell.busy || shell.offline || !shell.canWrite || !title.trim()}>Add task</button>
    </form>
  )
}

function TaskPanel({ shell, close, task, trace }: { shell: Shell; close(): void; task: TaskObject; trace: Trace | undefined }) {
  const [title, setTitle] = useState(task.data.title)
  useEffect(() => setTitle(task.data.title), [task.data.title])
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
        <blockquote class="source">{trace.source.passage.speaker && <b>{trace.source.passage.speaker}</b>} {trace.source.passage.text}</blockquote>
        <p class="quiet">{trace.source.kind === 'note' ? 'Line' : 'Message'} {trace.source.position} of “{trace.source.title}”{trace.source.passage.sentAt && `, sent ${trace.source.passage.sentAt}`}. {trace.source.gone && 'The note has changed since, and these words are no longer in it. '}{trace.plan && `${trace.plan.item.reason.replace(/\.$/, '')}.`}</p>
        <button type="button" onClick={() => { if (shell.split) close(); shell.go({ app: 'atlas' }) }}>Show in Atlas</button>
      </> : <p>{trace?.plan ? 'It was in a plan you accepted, but the plan named no message.' : maker(shell.project, task) ? `${maker(shell.project, task)} added this one.` : 'It was added by hand.'}</p>}
      {trace && trace.links.length > 0 && <><h2>Also tied to</h2>{trace.links.map(l => <blockquote key={l.passage.id} class="source"><b>{l.passage.speaker ?? l.title}</b> {l.passage.text}</blockquote>)}</>}
      <button type="button" class="link" disabled={off} onClick={async () => { if (await shell.act('task.remove', { projectId: task.projectId, taskId: task.id, version: task.version }, 'Task removed. You can bring it back from the board.') !== undefined) close() }}>Remove this task</button>
    </Dialog>
  )
}

function Pulse({ shell }: { shell: Shell }) {
  const p = shell.project!
  const [title, setTitle] = useState('')
  const [cause, setCause] = useState('')
  const [limit, setLimit] = useState(1)
  const off = shell.busy || shell.offline || !shell.canWrite
  const name = (id: string) => [...p.tasks, ...p.removed].find(t => t.id === id)?.data.title ?? 'a task'
  const runs = [...p.runs].reverse()
  return (
    <div class="pulse">
      <p class="lead">Pulse adds a follow-up task when another task is done. It works only inside this project and only while a rule is on.</p>
      {shell.canWrite && <form class="rule" onSubmit={async e => { e.preventDefault(); if (await shell.act('rule.add', { projectId: p.id, taskId: cause || null, addTitle: title, limit }, 'Rule is on.')) { setTitle(''); setCause('') } }}>
        <label class="field">When this is done<select value={cause} onChange={e => setCause(e.currentTarget.value)}><option value="">Any task</option>{p.tasks.filter(t => t.data.status !== 'done').map(t => <option key={t.id} value={t.id}>{t.data.title}</option>)}</select></label>
        <label class="field">Add this task<input value={title} maxLength={200} placeholder="Check {task} with a friend" onInput={e => setTitle(e.currentTarget.value)} /></label>
        <label class="field">Runs at most<select value={limit} onChange={e => setLimit(Number(e.currentTarget.value))}><option value={1}>Once</option><option value={5}>5 times</option><option value={20}>20 times</option></select></label>
        <button class="primary" disabled={off || !title.trim()}>Turn on this rule</button>
      </form>}
      {p.rules.length > 0 && <><div class="heading"><h2>Rules</h2><button type="button" class="danger" disabled={off || !p.rules.some(r => r.on)} onClick={() => shell.act('rules.stop', {}, 'Every rule in this workspace is off.')}>Stop all</button></div>
        <ul class="rows">{p.rules.map(r => {
          const used = p.runs.filter(x => x.data.ruleId === r.id).length, spent = used >= r.data.limit
          return <li key={r.id}><span>When {r.data.taskId ? `“${name(r.data.taskId)}”` : 'any task'} is done, add “{r.data.addTitle}” <span class="quiet">{spent ? 'Finished: ' : r.on ? 'On: ' : 'Off: '}ran {used} of {count(r.data.limit, 'time')}</span></span>
            {!spent && <button type="button" disabled={off} aria-pressed={r.on} onClick={() => shell.act('rule.set', { projectId: p.id, ruleId: r.id, on: !r.on }, r.on ? 'Rule is off.' : 'Rule is on.')}>{r.on ? 'Turn off' : 'Turn on'}</button>}
            <button type="button" disabled={off} aria-label={`Delete the rule that adds ${r.data.addTitle}`} onClick={() => shell.act('rule.remove', { projectId: p.id, ruleId: r.id }, 'Rule deleted.')}>Delete</button></li>
        })}</ul></>}
      {runs.length > 0 && <><h2>What Pulse did</h2><ul class="rows">{runs.map(r => <li key={r.id}><span>Added “{name(r.data.taskId)}” after “{name(r.data.causeTaskId)}” <span class="quiet">{when(r.createdAt)}</span></span>
        {r.data.state === 'undone' ? <span class="quiet">Undone</span> : <button type="button" disabled={off} aria-label={`Undo adding ${name(r.data.taskId)}`} onClick={() => shell.act('run.undo', { projectId: p.id, runId: r.id }, 'Undone.')}>Undo</button>}</li>)}</ul></>}
    </div>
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
