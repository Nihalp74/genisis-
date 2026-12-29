import { useState } from 'preact/hooks'
import type { Inspection, Relation, RestoreReceipt } from '@genesis/transfer'
import type { Shell } from '../app.tsx'
import { saveFile } from '../client.ts'
import { Icon, count, when } from '../parts.tsx'

const MEANS: Record<Relation, string> = {
  new: 'This project is not in this profile yet.',
  same: 'This profile already has exactly this version.',
  ahead: 'This continues the project you have here.',
  behind: 'This profile has a newer version, so the copy will not be restored.',
  diverged: 'The project changed here and in the copy separately. Restore it into another profile to keep both.',
}
const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'project'

export function Copies({ shell }: { shell: Shell }) {
  const { cards, act, say, profile, profiles, busy, offline } = shell
  const off = busy || offline
  const [chosen, setWhich] = useState(shell.capsule.projectId)
  const which = cards.find(c => c.id === chosen)?.id ?? cards[0]?.id ?? ''
  const [asText, setAsText] = useState('')
  const [pasted, setPasted] = useState('')
  const [file, setFile] = useState<{ raw: unknown; seen: Inspection } | null>(null)
  const [receipt, setReceipt] = useState<RestoreReceipt | null>(null)
  const [name, setName] = useState('')

  async function save() {
    const c = await act('copy.export', { projectId: which })
    if (!c) return
    const body = JSON.stringify(c)
    if (await saveFile(`${slug(c.project.title)}.gproj.json`, body)) { setAsText(''); say('Copy ready. Check your downloads.') } else { setAsText(body); say('No file was saved. You can copy the text below instead.', true) }
  }
  async function look(text: string) {
    setReceipt(null)
    setFile(null)
    let raw: unknown
    try { raw = JSON.parse(text) } catch { return say('That is not a Genesis copy. Choose a file that ends in .gproj.json.', true) }
    const seen = await act('copy.inspect', { file: raw })
    if (seen) setFile({ raw, seen })
  }
  async function restore() {
    const r = await act('copy.restore', { file: file!.raw })
    if (r) { setReceipt(r); setFile(null); setPasted('') }
  }

  return (
    <section class="copies">
      <h1>Copies and profiles</h1>
      <div>
        <h2>Save a copy</h2>
        <p>One file with the conversation, board and full history. Move it to another device yourself. It is not encrypted, so share it only with people who may read the conversation.</p>
        {cards.length ? <p class="actions"><select aria-label="Project to copy" value={which} onChange={e => { setWhich(e.currentTarget.value); setAsText('') }}>{cards.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
          <button type="button" class="primary" disabled={off || !which} onClick={save}>Save a copy</button></p> : <p class="quiet">There is no project in this profile yet.</p>}
        {asText && <><label class="field">Copy as text<textarea class="code" rows={5} readOnly value={asText} onFocus={e => e.currentTarget.select()} /></label>
          <button type="button" onClick={() => navigator.clipboard.writeText(asText).then(() => say('Copied.'), () => say('Copying was blocked. Select the text and copy it.', true))}>Copy text</button></>}
      </div>
      <div>
        <h2>Restore a copy</h2>
        <p>You will see what is inside before anything is stored in “{profile.name}”.</p>
        <p class="actions"><label class="button file">Choose a copy<input type="file" disabled={off} onChange={async e => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) f.size > 30_000_000 ? say('That file is too large to be a Genesis copy.', true) : await look(await f.text()) }} /></label></p>
        <details><summary>Paste a copy as text</summary><label class="field">Copy text<textarea class="code" rows={4} value={pasted} onInput={e => setPasted(e.currentTarget.value)} /></label><button type="button" disabled={off || !pasted.trim()} onClick={() => look(pasted)}>Check this copy</button></details>
        {file && <div class="inspect">
          <h3>{file.seen.title}</h3>
          <p>{count(file.seen.messages, 'message')}, {count(file.seen.tasks, 'task')} with {file.seen.progress.done} done, {count(file.seen.events, 'step')} of history. Saved {when(file.seen.exportedAt)} by Genesis {file.seen.appVersion}.</p>
          <p>{MEANS[file.seen.relation]}{file.seen.relation === 'ahead' && ` It adds ${count(file.seen.newEvents, 'step')}.`}</p>
          <p class="actions">{(file.seen.relation === 'new' || file.seen.relation === 'ahead') && <button type="button" class="primary" disabled={off} onClick={restore}>{file.seen.relation === 'new' ? 'Restore project' : 'Update project'}</button>}
            <button type="button" onClick={() => setFile(null)}>Cancel</button></p>
        </div>}
        {receipt && <div class="inspect" role="status">
          <h3>{Object.values(receipt.agrees).every(Boolean) ? `“${receipt.title}” is restored and matches the copy` : `“${receipt.title}” does not match the copy`}</h3>
          <ul class="agrees">{(['conversation', 'board', 'history'] as const).map(k => <li key={k} data-ok={receipt.agrees[k]}><Icon name={receipt.agrees[k] ? 'check' : 'close'} />{{ conversation: 'Conversation', board: 'Board', history: 'History' }[k]} {receipt.agrees[k] ? 'agrees' : 'differs'}</li>)}</ul>
          <button type="button" class="primary" onClick={() => shell.go({ app: 'board', projectId: receipt.projectId, taskId: null })}>Open the board</button>
        </div>}
      </div>
      <div>
        <h2>Profiles</h2>
        <p>Each profile keeps its own projects. A new one starts empty, which makes it a good place to test a restore. Profiles have no password.</p>
        <ul class="profiles">{profiles.map(p => <li key={p.id}><span>{p.name}</span>{p.id === profile.id ? <span class="quiet">In use</span> : <button type="button" disabled={off} onClick={() => shell.switchProfile(p.id)} aria-label={`Switch to ${p.name}`}>Switch</button>}</li>)}</ul>
        <form class="add" onSubmit={async e => { e.preventDefault(); const p = await act('profiles.create', { name }); if (p) { setName(''); await shell.switchProfile(p.id) } }}>
          <input value={name} maxLength={60} aria-label="New profile name" placeholder="New profile name" onInput={e => setName(e.currentTarget.value)} />
          <button disabled={off || !name.trim()}>Create and switch</button>
        </form>
      </div>
    </section>
  )
}
