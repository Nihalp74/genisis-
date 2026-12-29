import { useCallback, useEffect, useMemo, useState } from 'preact/hooks'
import { findProblems, latest, needsOf, type AppDef, type AppDraft, type AppItem, type AppSection } from '@genesis/forge'
import type { CatalogEntry, DraftCard } from '@genesis/host'
import type { Shell } from '../app.tsx'
import { saveFile } from '../client.ts'
import { Dialog, Icon, count, when } from '../parts.tsx'
import { AppView, type Filled } from './appview.tsx'

export function Forge({ shell }: { shell: Shell }) {
  const { client, workspace: w, fail, capsule, go, act, say, busy, offline, canWrite } = shell
  const [drafts, setDrafts] = useState<DraftCard[] | null>(null)
  useEffect(() => { client.ask(w.id, 'forge.list', {}).then(setDrafts, fail) }, [client, w.id, fail, capsule.draftId])
  if (capsule.draftId) return <Editor key={capsule.draftId} shell={shell} draftId={capsule.draftId} />
  const off = busy || offline
  async function read(f: File | undefined) {
    if (!f) return
    let def: unknown
    try { if (f.size > 200_000) throw 0; def = JSON.parse(await f.text()) } catch { return say('That is not a Genesis app. Choose a file that ends in .gapp.json.', true) }
    const r = await act('forge.create', { def }, 'Opened. Nothing in it runs until you install it.')
    if (r) go({ draftId: r.draftId })
  }
  return (
    <section class="apps">
      <h1>FORGE</h1>
      <p class="lead">Make a checklist app. You describe what is in it, and Genesis draws it, so an app holds no code.</p>
      {canWrite && <p class="actions"><button type="button" class="primary" disabled={off} onClick={async () => { const r = await act('forge.create', {}); if (r) go({ draftId: r.draftId }) }}>New checklist app</button>
        <label class="button file">Open an app file<input type="file" accept=".json,application/json" onChange={e => { void read(e.currentTarget.files?.[0]); e.currentTarget.value = '' }} /></label></p>}
      <ul class="rows">{drafts?.map(d => <li key={d.id}><span>{d.name} <span class="quiet">Revision {d.revision}, {when(d.changedAt)}</span></span><button type="button" aria-label={`Edit ${d.name}`} onClick={() => go({ draftId: d.id })}>{canWrite ? 'Edit' : 'Look'}</button></li>)}</ul>
    </section>
  )
}

/** Edits not saved yet, kept while the person looks at another app. */
const unsaved = new Map<string, string>()
const pretty = (d: AppDef) => JSON.stringify(d, null, 2)
const isRec = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
/** The form needs the right shape, even while the words in it are wrong. */
const fits = (v: unknown): v is AppDef => isRec(v) && Array.isArray(v.permissions) && Array.isArray(v.sections) && v.sections.every(s => isRec(s) && Array.isArray(s.items) && s.items.every(isRec))
const EXAMPLE = [{ id: 'task_example-1', title: 'Example task from a project' }, { id: 'task_example-2', title: 'Another example task' }]

function Editor({ shell, draftId }: { shell: Shell; draftId: string }) {
  const { client, workspace: w, fail, go, act, say, busy, offline, canWrite } = shell
  const [draft, setDraft] = useState<AppDraft | null>(null)
  const [source, setSource] = useState(unsaved.get(draftId) ?? '')
  const [mode, setMode] = useState<'form' | 'source'>('form')
  const [entry, setEntry] = useState<CatalogEntry | undefined>()
  const [try_, setTry] = useState<Filled>({ ticks: [], answers: {}, sent: [] })
  const [deleting, setDeleting] = useState(false)
  const [asText, setAsText] = useState('')

  const show = useCallback((d: AppDraft, keep = false) => { setDraft(d); if (!keep || !unsaved.has(draftId)) { unsaved.delete(draftId); setSource(pretty(latest(d).def)) } }, [draftId])
  const look = useCallback(async () => { setEntry((await client.ask(w.id, 'catalog.list', {})).find(l => l.draftId === draftId)) }, [client, w.id, draftId])
  useEffect(() => {
    client.ask(w.id, 'forge.open', { draftId }).then(d => show(d, true), e => { fail(e); go({ draftId: null }) })
    look().catch(fail)
  }, [client, w.id, draftId, show, look, fail, go])

  const parsed = useMemo((): { value: unknown; bad?: string } => { try { return { value: JSON.parse(source) } } catch (e) { return { value: null, bad: (e as Error).message } } }, [source])
  const problems = useMemo(() => parsed.bad ? [{ where: 'The source', what: `is not valid JSON: ${parsed.bad}`, level: 'error' as const }] : findProblems(parsed.value), [parsed])
  if (!draft) return <p class="quiet" aria-busy="true">Opening FORGE…</p>

  const saved = latest(draft), def = fits(parsed.value) ? parsed.value : null
  const wrong = problems.some(p => p.level === 'error'), changed = source !== pretty(saved.def)
  const off = busy || offline || !canWrite
  const type = (s: string) => { setSource(s); unsaved.set(draftId, s) }
  // In the form, permissions follow from what the app uses, so they cannot be forgotten or padded.
  const set = (d: AppDef) => type(pretty({ ...d, permissions: needsOf(d) }))
  const isNew = !entry || entry.release === 0
  return (
    <section class="apps">
      <div class="heading"><h1>{saved.def.name}</h1><button type="button" onClick={() => go({ draftId: null })}>All apps in FORGE</button></div>
      <div class="forge">
        <div>
          <div class="heading"><h2>Edit</h2><div class="tabs" role="group" aria-label="Way to edit"><button type="button" aria-pressed={mode === 'form'} onClick={() => setMode('form')}>Form</button><button type="button" aria-pressed={mode === 'source'} onClick={() => setMode('source')}>Source</button></div></div>
          {mode === 'source' ? <label class="field">App source<textarea class="code" rows={24} spellcheck={false} readOnly={!canWrite} value={source} onInput={e => type(e.currentTarget.value)} /></label>
            : def ? <fieldset disabled={!canWrite}><Form def={def} set={set} /></fieldset> : <p>The source cannot be shown as a form. Fix it in Source, or go back to a revision below.</p>}
          {problems.length > 0 && <div class="problems" role="status"><h3>{wrong ? 'Fix before saving' : 'Worth a look'}</h3><ul>{problems.slice(0, 12).map((p, i) => <li key={i} data-level={p.level}>{p.where} {p.what}.</li>)}</ul>{problems.length > 12 && <p class="quiet">And {problems.length - 12} more.</p>}</div>}
          {canWrite && <p class="actions">
            <button type="button" class="primary" disabled={off || wrong || !changed} onClick={async () => { const d = await act('forge.save', { draftId, version: draft.version, def: parsed.value }, 'Saved as a new revision.'); if (d) show(d) }}>Save revision</button>
            {changed && <button type="button" onClick={() => show(draft)}>Discard changes</button>}
            {!changed && <button type="button" disabled={off || entry?.release !== undefined && JSON.stringify(entry.def) === JSON.stringify(saved.def)} onClick={async () => { const r = await act('catalog.add', { draftId, version: draft.version }); if (r) { say(`Release ${r.release} is in the catalog.`); await look().catch(fail) } }}>{isNew ? 'Put in the catalog' : JSON.stringify(entry.def) === JSON.stringify(saved.def) ? `In the catalog, release ${entry.release}` : 'Release this revision'}</button>}
          </p>}
        </div>
        <div>
          <h2>Preview</h2>
          <div class="screen">{def && !wrong ? <><h2>{def.name}</h2><AppView def={def} run={try_} tasks={EXAMPLE} onChange={setTry} onSend={() => say('In the preview, nothing is added to a project.')} /></> : <p class="quiet">The preview comes back when the problems are fixed.</p>}</div>
          <p class="quiet">Try it here. What you fill in is not kept.</p>
        </div>
      </div>
      <details class="more" open={draft.revisions.length > 1}><summary>Revisions ({draft.revisions.length})</summary>
        <ol class="history">{[...draft.revisions].reverse().map((r, i) => <li key={r.n}><div class="revision"><p>Revision {r.n}. {r.note} <span class="quiet">{r.by && `${r.by}, `}{when(r.at)}</span></p>
          {i > 0 && canWrite && <button type="button" disabled={off || JSON.stringify(r.def) === JSON.stringify(saved.def)} onClick={async () => { const d = await act('forge.revert', { draftId, version: draft.version, revision: r.n }, `Back to revision ${r.n}. The later ones are still here.`); if (d) show(d) }} aria-label={`Go back to revision ${r.n}`}>Go back to this</button>}</div></li>)}</ol>
      </details>
      <details class="more"><summary>File and deletion</summary>
        <p class="actions">{shell.canExport && <button type="button" disabled={busy || offline} onClick={async () => { const d = await act('forge.export', { draftId }); if (!d) return; const body = pretty(d); if (await saveFile(`${d.name.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, '-') || 'app'}.gapp.json`, body)) say('App file ready. Check your downloads.'); else { setAsText(body); say('No file was saved. You can copy the text below instead.', true) } }}>Save as a file</button>}
          {canWrite && <button type="button" class="danger" onClick={() => setDeleting(true)}>Delete from FORGE</button>}</p>
        {asText && <textarea class="code" rows={8} readOnly value={asText} aria-label="App file as text" onFocus={e => e.currentTarget.select()} />}
      </details>
      {deleting && <Dialog title="Delete from FORGE" onClose={() => setDeleting(false)}>
        <h2>Delete {saved.def.name} from FORGE?</h2>
        <p>This deletes its {count(draft.revisions.length, 'revision')}. There is no undo. Where it is in the catalog or installed, it stays.</p>
        <p class="actions"><button type="button" class="danger" onClick={async () => { if (await act('forge.delete', { draftId }, 'Deleted from FORGE.') !== undefined) { unsaved.delete(draftId); go({ draftId: null }) } }}>Delete</button><button type="button" onClick={() => setDeleting(false)}>Keep it</button></p>
      </Dialog>}
    </section>
  )
}

function Form({ def, set }: { def: AppDef; set(d: AppDef): void }) {
  const s = (v: unknown) => (typeof v === 'string' ? v : '')
  const fresh = (kind: string) => { const used = new Set(def.sections.flatMap(x => [x.id, ...x.items.map(i => i.id)])); let n = 1; while (used.has(`${kind}-${n}`)) n++; return `${kind}-${n}` }
  const section = (at: number, x: AppSection | null) => set({ ...def, sections: def.sections.flatMap((o, i) => (i === at ? (x ? [x] : []) : [o])) })
  const move = <T,>(xs: T[], from: number, to: number) => { const c = [...xs]; c.splice(to, 0, ...c.splice(from, 1)); return c }
  const item = (at: number, k: number, x: AppItem | null) => section(at, { ...def.sections[at]!, items: def.sections[at]!.items.flatMap((o, i) => (i === k ? (x ? [x] : []) : [o])) })
  const { addTasks, ...plain } = def
  return (
    <div class="form">
      <label class="field">App name<input value={s(def.name)} maxLength={80} onInput={e => set({ ...def, name: e.currentTarget.value })} /></label>
      <label class="field">What it is for<textarea rows={2} maxLength={500} value={s(def.about)} onInput={e => set({ ...def, about: e.currentTarget.value })} /></label>
      {def.sections.map((x, i) => (
        <div class="block" key={x.id} role="group" aria-label={`Section ${i + 1}`}>
          <div class="line"><input aria-label={`Title of section ${i + 1}`} class="strong" maxLength={300} value={s(x.title)} onInput={e => section(i, { ...x, title: e.currentTarget.value })} />
            {i > 0 && <button type="button" class="icon-button" aria-label={`Move section ${i + 1} up`} title="Move up" onClick={() => set({ ...def, sections: move(def.sections, i, i - 1) })}><Icon name="up" /></button>}
            {def.sections.length > 1 && <button type="button" class="icon-button" aria-label={`Delete section ${i + 1}`} title="Delete section" onClick={() => section(i, null)}><Icon name="close" /></button>}</div>
          {x.from ? <p class="quiet">Lists the open tasks of the chosen project.</p> : <>
            <ul>{x.items.map((t, k) => (
              <li class="line" key={t.id}>
                <select aria-label={`Kind of item ${k + 1} in section ${i + 1}`} value={s(t.kind)} onChange={e => item(i, k, { ...t, kind: e.currentTarget.value as AppItem['kind'] })}><option value="check">Tick</option><option value="text">Answer</option></select>
                <input aria-label={`Item ${k + 1} in section ${i + 1}`} maxLength={300} value={s(t.text)} onInput={e => item(i, k, { ...t, text: e.currentTarget.value })} />
                {k > 0 && <button type="button" class="icon-button" aria-label={`Move item ${k + 1} in section ${i + 1} up`} title="Move up" onClick={() => section(i, { ...x, items: move(x.items, k, k - 1) })}><Icon name="up" /></button>}
                <button type="button" class="icon-button" aria-label={`Delete item ${k + 1} in section ${i + 1}`} title="Delete item" onClick={() => item(i, k, null)}><Icon name="close" /></button>
              </li>))}</ul>
            <button type="button" aria-label={`Add an item to section ${i + 1}`} onClick={() => section(i, { ...x, items: [...x.items, { id: fresh('item'), kind: 'check', text: '' }] })}>Add an item</button>
          </>}
        </div>
      ))}
      <p class="actions"><button type="button" onClick={() => set({ ...def, sections: [...def.sections, { id: fresh('section'), title: 'New section', items: [{ id: fresh('item'), kind: 'check', text: '' }] }] })}>Add a section</button>
        {!def.sections.some(x => x.from) && <button type="button" onClick={() => set({ ...def, sections: [...def.sections, { id: fresh('section'), title: 'Open tasks', from: 'open-tasks', items: [] }] })}>Add the project’s open tasks</button>}</p>
      <label class="check"><input type="checkbox" checked={addTasks !== undefined} onChange={() => set(addTasks === undefined ? { ...def, addTasks: 'Add unticked steps to the board' } : plain)} />Show a button that adds unticked items to the board</label>
      {addTasks !== undefined && <label key="button" class="field">Words on the button<input value={s(addTasks)} maxLength={60} onInput={e => set({ ...def, addTasks: e.currentTarget.value })} /></label>}
    </div>
  )
}
