import { useState } from 'preact/hooks'
import type { PlanObject } from '@genesis/contracts'
import type { Shell } from '../app.tsx'
import { count, when } from '../parts.tsx'

export function Hero({ shell }: { shell: Shell }) {
  const project = shell.project!
  const [convId, setConv] = useState(project.conversations.at(-1)!.id)
  const conv = project.conversations.find(c => c.id === convId) ?? project.conversations.at(-1)!
  const plans = project.plans.filter(p => p.data.conversationId === conv.id).reverse()
  const [latest, ...older] = plans
  return (
    <section>
      <h1>{latest ? 'Review the plan' : 'Plan this conversation'}</h1>
      {project.conversations.length > 1 && <label class="field narrow">Conversation
        <select value={conv.id} onChange={e => setConv(e.currentTarget.value)}>{project.conversations.map(c => <option key={c.id} value={c.id}>{c.data.title}, {when(c.createdAt)}</option>)}</select></label>}
      {latest ? <Plan key={latest.id} shell={shell} plan={latest} /> : <p class="lead">{count(conv.data.messages.length, 'message')} collected. Nothing becomes a task until you accept it.</p>}
      {latest ? <details class="more"><summary>Make a different plan</summary><Ways shell={shell} conversationId={conv.id} /></details> : <Ways shell={shell} conversationId={conv.id} />}
      {older.length > 0 && <details class="more"><summary>Earlier plans ({older.length})</summary>{older.map(p => <Plan key={p.id} shell={shell} plan={p} />)}</details>}
    </section>
  )
}

function Ways({ shell, conversationId }: { shell: Shell; conversationId: string }) {
  const { act, busy, offline, say } = shell
  const projectId = shell.project!.id
  const [reply, setReply] = useState('')
  const [prompt, setPrompt] = useState('')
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
        <p>Copy a request that includes the conversation, give it to any assistant you use, and paste its reply here. Genesis sends nothing itself.</p>
        <button type="button" disabled={off || !shell.canExport} onClick={copy}>Copy the request</button>
        {prompt && <textarea class="code" rows={4} readOnly value={prompt} aria-label="Request to copy" onFocus={e => e.currentTarget.select()} />}
        <label class="field">Assistant’s reply<textarea class="code" rows={4} value={reply} onInput={e => setReply(e.currentTarget.value)} /></label>
        <button type="button" disabled={off || !reply.trim()} onClick={async () => { if (await act('plan.import', { projectId, conversationId, text: reply })) setReply('') }}>Preview this plan</button>
      </div>
    </div>
  )
}

function Plan({ shell, plan }: { shell: Shell; plan: PlanObject }) {
  const open = plan.data.items.filter(i => i.state === 'open')
  const [skip, setSkip] = useState<Set<string>>(new Set())
  const [titles, setTitles] = useState<Record<string, string>>({})
  const conv = shell.project!.conversations.find(c => c.id === plan.data.conversationId)
  const picks = open.filter(i => !skip.has(i.id)).map(i => ({ itemId: i.id, title: titles[i.id] ?? i.title }))
  async function accept() {
    const r = await shell.act('plan.accept', { projectId: plan.projectId, planId: plan.id, version: plan.version, picks }, `${count(picks.length, 'task')} accepted.`)
    if (r) shell.go({ app: 'board', taskId: null })
  }
  return (
    <div class="plan">
      <p class="quiet">{plan.data.origin === 'offline-rules' ? 'Made by the offline rules. No AI model was used.' : 'Pasted in by you from outside Genesis. Check it before accepting.'} {when(plan.createdAt)}.</p>
      {plan.data.goal && <p class="lead">Goal: {plan.data.goal}</p>}
      <ul class="items">
        {plan.data.items.map(i => {
          const who = conv?.data.messages.find(m => m.id === i.messageId)?.speaker
          const taken = i.state === 'accepted', on = taken || !skip.has(i.id)
          const title = taken ? shell.project!.tasks.find(t => t.id === i.taskId)?.data.title ?? i.title : titles[i.id] ?? i.title
          return (
            <li key={i.id} class={on ? '' : 'skipped'}>
              <input type="checkbox" checked={on} disabled={taken} aria-label={`Accept ${title}`} onChange={() => setSkip(o => { const s = new Set(o); s.has(i.id) ? s.delete(i.id) : s.add(i.id); return s })} />
              <div>
                {taken ? <p class="title">{title} <span class="quiet">Accepted</span></p>
                  : <textarea class="title" rows={1} value={title} maxLength={200} aria-label="Task title" onKeyDown={e => { if (e.key === 'Enter') e.preventDefault() }} onInput={e => { const x = e.currentTarget.value; setTitles(o => ({ ...o, [i.id]: x })) }} />}
                {i.quote ? <blockquote><b>{who}</b> {i.quote.length > 280 ? `${i.quote.slice(0, 280)}…` : i.quote}</blockquote> : <p class="quiet">No message was named as its source.</p>}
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
