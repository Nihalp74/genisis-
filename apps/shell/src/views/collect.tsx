import { useMemo, useState } from 'preact/hooks'
import { SAMPLE_CONVERSATION, SAMPLE_TITLE, parseConversation } from '@genesis/hero'
import type { ConversationSource } from '@genesis/contracts'
import type { Shell } from '../app.tsx'
import { count } from '../parts.tsx'

export function Collect({ shell }: { shell: Shell }) {
  const { capsule: { draft }, go, act, say, busy, offline, cards } = shell
  const [file, setFile] = useState('')
  const [into, setInto] = useState(cards.find(c => c.id === shell.capsule.projectId)?.id ?? '')
  const [kind, setKind] = useState<'conversation' | 'note'>('conversation')
  const note = kind === 'note'
  const lines = useMemo(() => (note ? draft.text.split('\n').filter(l => l.trim()) : []), [note, draft.text])
  const messages = useMemo(() => parseConversation(draft.text), [draft.text])
  const sample = draft.text === SAMPLE_CONVERSATION
  const source: ConversationSource = sample ? { kind: 'sample' } : file ? { kind: 'file', name: file } : { kind: 'paste' }
  const edit = (d: Partial<typeof draft>) => go(now => ({ draft: { ...now.draft, ...d } }))

  async function read(f: File | undefined) {
    if (!f) return
    if (f.size > 2_000_000) return say('That file is larger than 2 MB. Paste the part you need instead.', true)
    const text = await f.text()
    if (text.includes('\u0000')) return say('That file is not plain text. Export the chat as .txt first.', true)
    setFile(f.name.slice(0, 200))
    edit({ text, title: draft.title || f.name.replace(/\.[^.]+$/, '').slice(0, 200) })
  }
  async function save(e: Event) {
    e.preventDefault()
    if (note) {
      const n = await act('note.add', { title: draft.title, text: draft.text, ...(file && { fileName: file }), ...(into && { projectId: into }) }, 'Note saved.')
      if (n) go({ app: 'atlas', projectId: n.projectId, taskId: null, draft: { title: '', text: '' } })
      return
    }
    const r = await act('conversation.collect', { title: draft.title, text: draft.text, source, ...(into && { projectId: into }) }, 'Conversation collected.')
    if (r) go({ app: 'hero', projectId: r.projectId, taskId: null, draft: { title: '', text: '' } })
  }

  return (
    <section>
      <div class="heading"><h1>{note ? 'Add a note' : 'Collect a conversation'}</h1>
        <div class="tabs" role="group" aria-label="What to add"><button type="button" aria-pressed={!note} onClick={() => setKind('conversation')}>Conversation</button><button type="button" aria-pressed={note} onClick={() => setKind('note')}>Note</button></div></div>
      <div class="collect">
        <form onSubmit={save}>
          <label class="field">Name<input value={draft.title} maxLength={200} required onInput={e => edit({ title: e.currentTarget.value })} /></label>
          {cards.length > 0 && <label class="field">Save in
            <select value={into} onChange={e => setInto(e.currentTarget.value)}><option value="">A new project</option>{cards.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>}
          <label class="field">{note ? 'Note' : 'Conversation'}
            <textarea rows={12} value={draft.text} required placeholder={note ? 'One thought on each line' : 'Meera: We need to…\nDev: Let’s…'} onInput={e => { if (file) setFile(''); edit({ text: e.currentTarget.value }) }} /></label>
          <p class="actions">
            <label class="button file">Choose a text file<input type="file" accept=".txt,.md,text/plain" onChange={e => { void read(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} /></label>
            {!draft.text && !note && <button type="button" onClick={() => edit({ title: draft.title || SAMPLE_TITLE, text: SAMPLE_CONVERSATION })}>Use the sample</button>}
          </p>
          <p class="actions"><button class="primary" disabled={busy || offline || !shell.canWrite || !(note ? lines.length : messages.length) || !draft.title.trim()}>{note ? 'Save note' : 'Collect conversation'}</button></p>
          <p class="quiet">{note ? 'Each line can become a task or explain one.' : 'WhatsApp exports and lines that start with a name are recognised.'} {shell.client.edition === 'server' ? 'The text stays on this computer.' : 'The text stays in this browser.'}</p>
        </form>
        {note ? <div class="preview"><h2>{lines.length ? count(lines.length, 'line') : 'Lines will show here'}</h2><ol class="messages">{lines.slice(0, 60).map((l, i) => <li key={i}><p>{l}</p></li>)}</ol></div> : <div class="preview" aria-live="polite">
          <h2>{messages.length ? `${count(messages.length, 'message')} found` : 'Messages will show here'}</h2>
          {sample && <p class="quiet">This is a made-up sample conversation.</p>}
          <ol class="messages">{messages.slice(0, 60).map((m, i) => <li key={i}><b>{m.speaker}</b><p>{m.text}</p></li>)}</ol>
          {messages.length > 60 && <p class="quiet">And {messages.length - 60} more.</p>}
        </div>}
      </div>
    </section>
  )
}
