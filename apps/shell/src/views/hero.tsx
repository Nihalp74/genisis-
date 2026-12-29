import { useState } from 'preact/hooks'
import { passagesOf, type Finding, type PlanObject, type ReviewObject } from '@genesis/contracts'
import type { Shell } from '../app.tsx'
import { count, when } from '../parts.tsx'

export function Hero({ shell }: { shell: Shell }) {
  const project = shell.project!
  const sources = [...project.conversations, ...project.notes].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  const [chosen, setChosen] = useState(project.plans.at(-1)?.data.conversationId ?? sources.at(-1)?.id)
  const source = sources.find(c => c.id === chosen) ?? sources.at(-1)
  if (!source) return <section class="empty"><h1>Nothing to plan from yet</h1><p>Add a conversation or a note to this project first.</p><button type="button" class="primary" onClick={() => shell.go({ app: 'collect' })}>Add one</button></section>
  const [latest, ...older] = project.plans.filter(p => p.data.conversationId === source.id).reverse()
  return (
    <section>
      <h1>{latest ? 'Review the plan' : `Plan this ${source.kind}`}</h1>
      {sources.length > 1 && <label class="field narrow">Plan from
        <select value={source.id} onChange={e => setChosen(e.currentTarget.value)}>{sources.map(c => <option key={c.id} value={c.id}>{c.data.title} ({c.kind})</option>)}</select></label>}
      {latest ? <><Plan key={latest.id} shell={shell} plan={latest} /><Reviews key={`r${latest.id}`} shell={shell} plan={latest} /></> : <p class="lead">{count(passagesOf(source).length, source.kind === 'note' ? 'line' : 'message')} to read. Nothing becomes a task until you accept it.</p>}
      {latest ? shell.canWrite && <details class="more"><summary>Make a different plan</summary><Ways shell={shell} conversationId={source.id} /></details> : <Ways shell={shell} conversationId={source.id} />}
      {older.length > 0 && <details class="more"><summary>Earlier plans ({older.length})</summary>{older.map(p => <Plan key={p.id} shell={shell} plan={p} />)}</details>}
    </section>
  )
}

const TELLS = { agree: 'Agrees', change: 'Reword', drop: 'Leave out', add: 'Add' } as const

/** What reviewers think, one block for each, with their open points to decide. */
function Reviews({ shell, plan }: { shell: Shell; plan: PlanObject }) {
  const reviews = shell.project!.reviews.filter(r => r.data.planId === plan.id).reverse()
  const open = plan.data.items.some(i => i.state === 'open')
  return <div class="reviews">
    {reviews.length > 0 && <h2>Second opinions</h2>}
    {reviews.map(r => <Review key={r.id} shell={shell} plan={plan} review={r} />)}
    {open && <details class="more" open={!reviews.length}><summary>Get a second opinion</summary><Ask shell={shell} plan={plan} /></details>}
  </div>
}

function Review({ shell, plan, review }: { shell: Shell; plan: PlanObject; review: ReviewObject }) {
  const [on, setOn] = useState<Set<string>>(new Set())
  const points = review.data.findings.filter(f => f.verdict !== 'agree'), agrees = review.data.findings.length - points.length
  const item = (f: Finding) => plan.data.items.find(i => i.id === f.itemId)
  const canPick = (f: Finding) => f.state === 'open' && (f.verdict === 'add' || item(f)?.state === 'open')
  const picked = points.filter(f => on.has(f.id) && canPick(f)).map(f => f.id)
  const off = shell.busy || shell.offline || !shell.canWrite || !picked.length
  const settle = async (yes: boolean) => {
    if (await shell.act('review.settle', { projectId: plan.projectId, reviewId: review.id, version: review.version, planVersion: plan.version, approve: yes ? picked : [], dismiss: yes ? [] : picked }, yes ? `${count(picked.length, 'change')} made to the plan.` : 'Set aside. The plan stays as it was.') !== undefined) setOn(new Set())
  }
  return (
    <article class="review">
      <h3>{review.data.author}</h3>
      <p class="quiet">{review.data.origin === 'offline-checks' ? 'Four fixed text checks, not an AI model.' : review.data.origin === 'manual-import' ? 'Pasted in from outside Genesis.' : 'Written here.'} {when(review.createdAt)}. {points.length ? `Disagrees on ${count(points.length, 'point')}` : 'No disagreement'}{agrees > 0 && `, agrees on ${agrees}`}.</p>
      {points.length > 0 && <ul class="points">{points.map(f => (
        <li key={f.id}>
          {canPick(f) && shell.canWrite ? <input type="checkbox" checked={on.has(f.id)} aria-label={`Choose: ${TELLS[f.verdict]} ${f.title ?? item(f)?.title}`} onChange={() => setOn(o => { const s = new Set(o); s.has(f.id) ? s.delete(f.id) : s.add(f.id); return s })} /> : <span />}
          <div><p><b>{TELLS[f.verdict]}</b> {f.verdict === 'add' ? f.title : f.verdict === 'change' ? <>{f.state === 'approved' ? 'the task' : `“${item(f)?.title}”`} as “{f.title}”</> : `“${item(f)?.title}”`}</p><p class="quiet">{f.reason}</p></div>
          <span class="quiet">{f.state === 'approved' ? 'Approved' : f.state === 'dismissed' ? 'Set aside' : !canPick(f) ? 'Already decided' : ''}</span>
        </li>))}</ul>}
      {shell.canWrite && points.some(canPick) && <p class="actions"><button type="button" class="primary" disabled={off} onClick={() => settle(true)}>Approve {picked.length || ''} selected</button><button type="button" disabled={off} onClick={() => settle(false)}>Set aside selected</button></p>}
    </article>
  )
}

function Ask({ shell, plan }: { shell: Shell; plan: PlanObject }) {
  const { act, say, busy, offline } = shell, off = busy || offline
  const at = { projectId: plan.projectId, planId: plan.id }
  const [who, setWho] = useState(''), [reply, setReply] = useState(''), [prompt, setPrompt] = useState('')
  const [mine, setMine] = useState({ itemId: '', verdict: 'drop' as 'drop' | 'change', title: '', reason: '' })
  const adding = mine.itemId === '', titled = adding || mine.verdict === 'change'
  async function copy() {
    const r = await act('review.prompt', at)
    if (!r) return
    setPrompt(r.prompt)
    try { await navigator.clipboard.writeText(r.prompt); say('Request copied. Give it to a different assistant than the planner.') } catch { say('Copying was blocked. Select the request below and copy it.', true) }
  }
  return (
    <div class="ways">
      <div>
        <h3>Offline checks</h3>
        <p>Looks for tasks with no source, repeats, tasks the source says not to do, and tasks the plan missed.</p>
        <button type="button" disabled={off} onClick={() => act('review.offline', at, 'Checks finished.')}>Run the checks</button>
        <h3>Your own point</h3>
        <form class="stack" onSubmit={async e => { e.preventDefault(); if (await act('review.add', { ...at, itemId: adding ? null : mine.itemId, verdict: adding ? 'add' : mine.verdict, reason: mine.reason, ...(titled && { title: mine.title }) }, 'Your point is recorded.')) setMine({ itemId: '', verdict: 'drop', title: '', reason: '' }) }}>
          <label class="field">About<select value={mine.itemId} onChange={e => { const x = e.currentTarget.value; setMine(o => ({ ...o, itemId: x })) }}><option value="">Something missing</option>{plan.data.items.filter(i => i.state === 'open').map(i => <option key={i.id} value={i.id}>{i.title}</option>)}</select></label>
          {!adding && <label class="field">Suggestion<select value={mine.verdict} onChange={e => { const x = e.currentTarget.value as 'drop'; setMine(o => ({ ...o, verdict: x })) }}><option value="drop">Leave it out</option><option value="change">Reword it</option></select></label>}
          {titled && <label key="title" class="field">{adding ? 'Task to add' : 'New wording'}<input value={mine.title} maxLength={200} onInput={e => { const x = e.currentTarget.value; setMine(o => ({ ...o, title: x })) }} /></label>}
          <label key="reason" class="field">Reason<input value={mine.reason} maxLength={500} onInput={e => { const x = e.currentTarget.value; setMine(o => ({ ...o, reason: x })) }} /></label>
          <button disabled={off || !mine.reason.trim() || (titled && !mine.title.trim())}>Record my point</button>
        </form>
      </div>
      <div>
        <h3>Another assistant</h3>
        <p>Copy a request with the plan and its source, give it to an assistant that did not write the plan, and paste its reply.</p>
        <button type="button" disabled={off || !shell.canExport} onClick={copy}>Copy the review request</button>
        {prompt && <textarea class="code" rows={4} readOnly value={prompt} aria-label="Review request to copy" onFocus={e => e.currentTarget.select()} />}
        <label class="field">Reviewer’s name<input value={who} maxLength={60} placeholder="For example, the assistant you used" onInput={e => setWho(e.currentTarget.value)} /></label>
        <label class="field">Reviewer’s reply<textarea class="code" rows={4} value={reply} onInput={e => setReply(e.currentTarget.value)} /></label>
        <button type="button" disabled={off || !reply.trim() || !who.trim()} onClick={async () => { if (await act('review.import', { ...at, text: reply, author: who }, 'Review added.')) setReply('') }}>Add this review</button>
      </div>
    </div>
  )
}

function Ways({ shell, conversationId }: { shell: Shell; conversationId: string }) {
  const { act, busy, offline, say } = shell
  const projectId = shell.project!.id
  const [reply, setReply] = useState('')
  const [prompt, setPrompt] = useState('')
  const [who, setWho] = useState('')
  const off = busy || offline || !shell.canWrite
  async function copy() {
    const r = await act('plan.prompt', { projectId, conversationId })
    if (!r) return
    setPrompt(r.prompt)
    try { await navigator.clipboard.writeText(r.prompt); say('Request copied. Paste it into an assistant you use.') } catch { say('Copying was blocked. Select the request below and copy it.', true) }
  }
  return (
    <div class="ways">
      <div>
        <h2>Use the offline rules</h2>
        <p>Finds sentences such as “we need to” and “let’s”. This is a fixed set of text rules, not an AI model, so it misses work that is only implied.</p>
        <button type="button" class="primary" disabled={off} onClick={() => act('plan.offline', { projectId, conversationId })}>Find tasks offline</button>
      </div>
      <div>
        <h2>Bring a plan from an assistant</h2>
        <p>Copy a request that includes the source, give it to any assistant you use, and paste its reply here. Genesis sends nothing itself.</p>
        <button type="button" disabled={off || !shell.canExport} onClick={copy}>Copy the request</button>
        {prompt && <textarea class="code" rows={4} readOnly value={prompt} aria-label="Request to copy" onFocus={e => e.currentTarget.select()} />}
        <label class="field">Planner’s name (optional)<input value={who} maxLength={60} onInput={e => setWho(e.currentTarget.value)} /></label>
        <label class="field">Assistant’s reply<textarea class="code" rows={4} value={reply} onInput={e => setReply(e.currentTarget.value)} /></label>
        <button type="button" disabled={off || !reply.trim()} onClick={async () => { if (await act('plan.import', { projectId, conversationId, text: reply, ...(who.trim() && { author: who }) })) setReply('') }}>Preview this plan</button>
      </div>
    </div>
  )
}

function Plan({ shell, plan }: { shell: Shell; plan: PlanObject }) {
  const open = plan.data.items.filter(i => i.state === 'open')
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [titles, setTitles] = useState<Record<string, string>>({})
  const source = [...shell.project!.conversations, ...shell.project!.notes].find(c => c.id === plan.data.conversationId)
  const picks = open.filter(i => !skip.has(i.id)).map(i => ({ itemId: i.id, title: titles[i.id] ?? i.title }))
  async function accept() {
    const r = await shell.act('plan.accept', { projectId: plan.projectId, planId: plan.id, version: plan.version, picks }, `${count(picks.length, 'task')} accepted.`)
    if (r) shell.go(now => ({ app: 'board', taskId: null, view: now.view === 'kanban' ? 'kanban' : 'list' }))
  }
  return (
    <div class="plan">
      <p class="quiet">{plan.data.origin === 'offline-rules' ? 'Made by the offline rules. No AI model was used.' : `Planned by ${plan.data.author ?? 'someone outside Genesis'} and pasted in. Check it before accepting.`} {when(plan.createdAt)}.</p>
      {plan.data.goal && <p class="lead">Goal: {plan.data.goal}</p>}
      <ul class="items">
        {plan.data.items.map(i => {
          const who = source && passagesOf(source).find(m => m.id === i.messageId)?.speaker
          const taken = i.state !== 'open', on = i.state === 'accepted' || (!taken && !skip.has(i.id))
          const title = taken ? [...shell.project!.tasks, ...shell.project!.removed].find(t => t.id === i.taskId)?.data.title ?? i.title : titles[i.id] ?? i.title
          return (
            <li key={i.id} class={on ? '' : 'skipped'}>
              <input type="checkbox" checked={on} disabled={taken} aria-label={`Accept ${title}`} onChange={() => setSkip(o => { const s = new Set(o); s.has(i.id) ? s.delete(i.id) : s.add(i.id); return s })} />
              <div>
                {taken ? <p class="title">{title} <span class="quiet">{i.state === 'accepted' ? 'Accepted' : 'Left out after review'}</span></p>
                  : <textarea class="title" rows={1} value={title} maxLength={200} aria-label="Task title" onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} onInput={e => { const x = e.currentTarget.value; setTitles(o => ({ ...o, [i.id]: x })) }} />}
                {i.quote ? <blockquote>{who && <b>{who}</b>} {i.quote.length > 280 ? `${i.quote.slice(0, 280)}…` : i.quote}</blockquote> : <p class="quiet">No source was named for it.</p>}
                <p class="quiet">{i.reason}</p>
              </div>
            </li>
          )
        })}
      </ul>
      {open.length > 0 ? <p class="accept"><button type="button" class="primary" disabled={shell.busy || shell.offline || !shell.canWrite || !picks.length || picks.some(p => !p.title.trim())} onClick={accept}>{picks.length ? `Accept ${count(picks.length, 'task')}` : 'Choose a task to accept'}</button></p>
        : <p class="actions"><button type="button" class="primary" onClick={() => shell.go({ app: 'board' })}>Open the board</button></p>}
    </div>
  )
}
