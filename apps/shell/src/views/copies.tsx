import { useState } from 'preact/hooks'
import { isSealed, openSealed, sealCopy, type Inspection, type Relation, type RestoreReceipt } from '@genesis/transfer'
import type { Shell } from '../app.tsx'
import { saveFile } from '../client.ts'
import { Icon, count, when } from '../parts.tsx'

const MEANS: Record<Relation, string> = {
  new: 'This project is not in this workspace yet.',
  same: 'This workspace already has exactly this version.',
  ahead: 'This continues the project you have here.',
  behind: 'This workspace has a newer version, so the copy will not be restored.',
  diverged: 'The project changed here and in the copy separately. Restore it into another workspace to keep both.',
}
const slug = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-|-$/g, '').slice(0, 60) || 'project'

export function Copies({ shell }: { shell: Shell }) {
  const { cards, act, say, workspace, busy, offline } = shell
  const [working, setWorking] = useState(false)
  const off = busy || offline || working
  const [chosen, setWhich] = useState(shell.capsule.projectId)
  const which = cards.find(c => c.id === chosen)?.id ?? cards[0]?.id ?? ''
  const [asText, setAsText] = useState('')
  const [pasted, setPasted] = useState('')
  const [file, setFile] = useState<{ raw: unknown; seen: Inspection } | null>(null)
  const [receipt, setReceipt] = useState<RestoreReceipt | null>(null)
  const [lock, setLock] = useState('')
  const [sealed, setSealed] = useState<unknown>(null)
  const [key, setKey] = useState('')

  async function save() {
    if (lock && lock.length < 10) return say('Use a password of at least 10 characters for the copy.', true)
    const c = await act('copy.export', { projectId: which })
    if (!c) return
    setWorking(true)
    let body = JSON.stringify(c)
    try { if (lock) body = JSON.stringify(await sealCopy(body, lock)) } catch (e) { return say((e as Error).message, true) } finally { setWorking(false) }
    if (await saveFile(`${slug(c.project.title)}.gproj.json`, body)) { setAsText(''); setLock(''); say('Copy ready. Check your downloads.') } else { setAsText(body); say('No file was saved. You can copy the text below instead.', true) }
  }
  async function look(text: string) {
    setReceipt(null)
    setFile(null)
    let raw: unknown
    try { raw = JSON.parse(text) } catch { return say('That is not a Genesis copy. Choose a file that ends in .gproj.json.', true) }
    if (isSealed(raw)) { setSealed(raw); return }
    setSealed(null)
    const seen = await act('copy.inspect', { file: raw })
    if (seen) setFile({ raw, seen })
  }
  async function unlock(e: Event) {
    e.preventDefault()
    setWorking(true)
    let text = ''
    try { text = await openSealed(sealed, key) } catch (x) { return say((x as Error).message, true) } finally { setWorking(false) }
    setKey('')
    setSealed(null)
    await look(text)
  }
  async function restore() {
    const r = await act('copy.restore', { file: file!.raw })
    if (r) { setReceipt(r); setFile(null); setPasted('') }
  }

  return (
    <section class="copies">
      <h1>Copies</h1>
      <div>
        <h2>Save a copy</h2>
        <p>One file with the conversation, board and full history. Move it to another device yourself. Set a password if anyone else could get hold of the file. Without that password the copy cannot be opened, not even by Genesis.</p>
        {!shell.canExport ? <p class="quiet">An owner has not allowed you to take copies out of this workspace.</p> : cards.length ? <><p class="actions"><select aria-label="Project to copy" value={which} onChange={e => { setWhich(e.currentTarget.value); setAsText('') }}>{cards.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select>
          </p><label class="field narrow">Password for the copy (optional)<input type="password" autocomplete="new-password" value={lock} onInput={e => setLock(e.currentTarget.value)} /></label>
          <button type="button" class="primary" disabled={off || !which} onClick={save}>{working ? 'Protecting…' : lock ? 'Save a protected copy' : 'Save a copy'}</button></> : <p class="quiet">There is no project in this workspace yet.</p>}
        {asText && <><label class="field">Copy as text<textarea class="code" rows={5} readOnly value={asText} onFocus={e => e.currentTarget.select()} /></label>
          <button type="button" onClick={() => navigator.clipboard.writeText(asText).then(() => say('Copied.'), () => say('Copying was blocked. Select the text and copy it.', true))}>Copy text</button></>}
      </div>
      {shell.canWrite && <div>
        <h2>Restore a copy</h2>
        <p>You will see what is inside before anything is stored in “{workspace.name}”.</p>
        <p class="actions"><label class="button file">Choose a copy<input type="file" disabled={off} onChange={async e => { const f = e.currentTarget.files?.[0]; e.currentTarget.value = ''; if (f) f.size > 60_000_000 ? say('That file is too large to be a Genesis copy.', true) : await look(await f.text()) }} /></label></p>
        <details><summary>Paste a copy as text</summary><label class="field">Copy text<textarea class="code" rows={4} value={pasted} onInput={e => setPasted(e.currentTarget.value)} /></label><button type="button" disabled={off || !pasted.trim()} onClick={() => look(pasted)}>Check this copy</button></details>
        {sealed !== null && <form class="inspect" onSubmit={unlock}><h3>This copy is protected</h3><label class="field narrow">Password<input type="password" autocomplete="off" required value={key} onInput={e => setKey(e.currentTarget.value)} /></label><button class="primary" disabled={off || !key}>{working ? 'Opening…' : 'Open copy'}</button></form>}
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
      </div>}
    </section>
  )
}
