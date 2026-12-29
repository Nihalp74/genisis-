import { useCallback, useEffect, useState } from 'preact/hooks'
import type { BackupInfo } from '@genesis/host'
import type { Grant, Invitation, LogEntry, Member, Role } from '@genesis/identity'
import type { Shell } from '../app.tsx'
import type { AuthAction, SessionInfo } from '../client.ts'
import { when } from '../parts.tsx'

const ROLE: Record<Role, string> = { owner: 'Owner', member: 'Member', reviewer: 'Reviewer' }
const MEANS: Record<Role, string> = { owner: 'Changes work and manages people, backups and deletion.', member: 'Changes work.', reviewer: 'Reads, and gives opinions on plans.' }

export function WorkspaceView({ shell }: { shell: Shell }) {
  const { workspace: w, workspaces, act, busy, offline, say } = shell
  const off = busy || offline, owner = w.role === 'owner', server = shell.client.edition === 'server'
  const [name, setName] = useState('')
  const [rename, setRename] = useState(w.name)
  const [confirm, setConfirm] = useState('')
  return (
    <section class="copies">
      <h1>{w.name}</h1>
      <div>
        <h2>Workspaces</h2>
        <p>Each workspace keeps its own projects. Nothing in one can be read from another.</p>
        <ul class="rows">{workspaces.map(p => <li key={p.id}><span>{p.name}{server && <span class="quiet"> {ROLE[p.role]}</span>}</span>{p.id === w.id ? <span class="quiet">In use</span> : <button type="button" disabled={off} onClick={() => shell.switchTo(p.id)} aria-label={`Switch to ${p.name}`}>Switch</button>}</li>)}</ul>
        <form class="add" onSubmit={async e => { e.preventDefault(); const p = await act('workspaces.create', { name }); if (p) { setName(''); await shell.switchTo(p.id) } }}>
          <input value={name} maxLength={60} aria-label="New workspace name" placeholder="New workspace name" onInput={e => setName(e.currentTarget.value)} />
          <button disabled={off || !name.trim()}>Create and switch</button>
        </form>
      </div>
      {server && <People shell={shell} />}
      {server && owner && <BackupList shell={shell} />}
      {server && owner && <Log shell={shell} />}
      {owner && <div>
        <h2>Rename or delete</h2>
        <form class="add" onSubmit={async e => { e.preventDefault(); if (await act('workspace.rename', { name: rename }, 'Workspace renamed.') !== undefined) await shell.reload() }}>
          <input value={rename} maxLength={60} aria-label="Workspace name" onInput={e => setRename(e.currentTarget.value)} />
          <button disabled={off || !rename.trim() || rename.trim() === w.name}>Rename workspace</button>
        </form>
        <details><summary>Delete this workspace</summary>
          <p>This removes every project in it{server && ', its backups,'} and everyone’s access. There is no undo.</p>
          <label class="field">Type “{w.name}” to confirm<input value={confirm} onInput={e => setConfirm(e.currentTarget.value)} /></label>
          <button type="button" class="danger" disabled={off || confirm !== w.name} onClick={async () => { if (await shell.actAndLeave('workspace.delete', { confirmName: confirm })) say('Workspace deleted.') }}>Delete workspace</button>
        </details>
      </div>}
      {server && <Account shell={shell} />}
    </section>
  )
}

/** Loads a list and gives a way to load it again. */
function useList<T>(load: () => Promise<T[]>, fail: (e: unknown) => void): [T[], () => void] {
  const [rows, set] = useState<T[]>([])
  const again = useCallback(() => { load().then(set, fail) }, [load, fail])
  useEffect(again, [again])
  return [rows, again]
}

function People({ shell }: { shell: Shell }) {
  const { client, workspace: w, act, busy, offline, fail, say } = shell
  const off = busy || offline, owner = w.role === 'owner'
  const [people, again] = useList<Member>(useCallback(() => client.ask(w.id, 'members.list', {}), [client, w.id]), fail)
  const [g, setG] = useState<Grant>({ role: 'member', canExport: false })
  const [made, setMade] = useState<Invitation | null>(null)
  const set = async (m: Member, next: Partial<Grant>) => { await act('members.set', { accountId: m.accountId, role: m.role, canExport: m.canExport, ...next }, `${m.name} updated.`); again(); await shell.reload() }
  return (
    <div>
      <h2>People</h2>
      <ul class="rows people">{people.map(m => {
        const me = m.name === shell.me
        return <li key={m.accountId}><span>{m.name}{me && <span class="quiet"> You</span>}</span>
          {owner ? <>
            <select aria-label={`Role of ${m.name}`} disabled={off} value={m.role} onChange={e => set(m, { role: e.currentTarget.value as Role })}>{(['owner', 'member', 'reviewer'] as const).map(r => <option key={r} value={r}>{ROLE[r]}</option>)}</select>
            {m.role !== 'owner' && <label class="check"><input type="checkbox" disabled={off} checked={m.canExport} onChange={e => set(m, { canExport: e.currentTarget.checked })} />May take copies</label>}
            {!me && <button type="button" disabled={off} aria-label={`Remove ${m.name}`} onClick={async () => { await act('members.remove', { accountId: m.accountId }, `${m.name} no longer has access.`); again() }}>Remove</button>}
          </> : <span class="quiet">{ROLE[m.role]}</span>}
          {me && people.length > 1 && <button type="button" disabled={off} onClick={() => shell.actAndLeave('workspace.leave', {})}>Leave</button>}
        </li>
      })}</ul>
      {owner && <>
        <h3>Invite someone</h3>
        <p class="actions">
          <select aria-label="Role for the invitation" value={g.role} onChange={e => setG({ ...g, role: e.currentTarget.value as Role })}>{(['member', 'reviewer', 'owner'] as const).map(r => <option key={r} value={r}>{ROLE[r]}</option>)}</select>
          {g.role !== 'owner' && <label class="check"><input type="checkbox" checked={g.canExport} onChange={e => setG({ ...g, canExport: e.currentTarget.checked })} />May take copies</label>}
          <button type="button" disabled={off} onClick={async () => { const i = await act('members.invite', g); if (i) setMade(i) }}>Make an invitation</button>
        </p>
        <p class="quiet">{MEANS[g.role]}</p>
        {made && <div class="inspect"><p>Give this code to one person. It works once, on this computer, until {when(made.expiresAt)}. It will not be shown again.</p><p class="bigcode">{made.code}</p>
          <button type="button" onClick={() => navigator.clipboard.writeText(made.code).then(() => say('Code copied.'), () => say('Copying was blocked. Select the code and copy it.', true))}>Copy code</button></div>}
      </>}
    </div>
  )
}

function BackupList({ shell }: { shell: Shell }) {
  const { client, workspace: w, act, busy, offline, fail } = shell
  const [rows, again] = useList<BackupInfo>(useCallback(() => client.ask(w.id, 'backups.list', {}), [client, w.id]), fail)
  const off = busy || offline
  return (
    <div>
      <h2>Backups</h2>
      <p>Genesis backs up this workspace once a day when something changed, checks each backup, and keeps the newest seven. They are on the same computer, so save copies somewhere else as well.</p>
      <ul class="rows">{rows.map(b => <li key={b.id}><span>{when(b.madeAt)} <span class="quiet">{Math.max(1, Math.round(b.bytes / 1024))} KB</span></span>
        <button type="button" disabled={off} aria-label={`Restore the backup from ${when(b.madeAt)}`} onClick={async () => { const r = await act('backups.restore', { backupId: b.id, name: `${w.name.slice(0, 30)} from ${when(b.madeAt)}` }, 'Restored as a new workspace.'); if (r) await shell.switchTo(r.id) }}>Restore as new workspace</button></li>)}</ul>
      {!rows.length && <p class="quiet">No backup yet.</p>}
      <button type="button" disabled={off} onClick={async () => { await act('backups.make', {}, 'Backup made and checked.'); again() }}>Back up now</button>
    </div>
  )
}

function Log({ shell }: { shell: Shell }) {
  const { client, workspace: w, fail } = shell
  const [open, setOpen] = useState(false)
  return <details onToggle={e => setOpen(e.currentTarget.open)}><summary>Activity in this workspace</summary>{open && <LogRows load={() => client.ask(w.id, 'workspace.log', {})} fail={fail} />}</details>
}
function LogRows({ load, fail }: { load(): Promise<LogEntry[]>; fail(e: unknown): void }) {
  const [rows, set] = useState<LogEntry[] | null>(null)
  useEffect(() => { load().then(set, fail) }, [])
  return rows && <ul class="rows">{rows.map((r, i) => <li key={i}><span>{r.action}</span><span class="quiet">{r.by}, {when(r.at)}</span></li>)}{!rows.length && <li class="quiet">Nothing recorded yet.</li>}</ul>
}

function Account({ shell }: { shell: Shell }) {
  const { client, say, fail } = shell
  const [sessions, setSessions] = useState<SessionInfo[]>([])
  const [v, setV] = useState({ old: '', password: '', again: '', code: '', leave: '' })
  const [busy, setBusy] = useState(false)
  const run = useCallback(async (action: AuthAction, args: Record<string, string> = {}, done = '') => {
    setBusy(true)
    try { const r = await client.auth!(action, args); if (r.sessions) setSessions(r.sessions); if (done) say(done); return r } catch (e) { fail(e); return undefined } finally { setBusy(false) }
  }, [client, say, fail])
  useEffect(() => { void run('sessions') }, [run])
  const field = (k: keyof typeof v) => ({ value: v[k], onInput: (e: { currentTarget: HTMLInputElement }) => { const x = e.currentTarget.value; setV(o => ({ ...o, [k]: x })) } })
  const others = sessions.filter(s => !s.current).length
  return (
    <div>
      <h2>Your account</h2>
      <p class="actions"><span>Signed in as <b>{shell.me}</b></span><button type="button" disabled={busy} onClick={() => shell.signOut()}>Sign out</button></p>
      <form class="add" onSubmit={async e => { e.preventDefault(); if (await run('accept', { code: v.code }, 'You joined the workspace.')) { setV(o => ({ ...o, code: '' })); await shell.reload() } }}>
        <input {...field('code')} aria-label="Invitation code" placeholder="Invitation code" autocomplete="off" /><button disabled={busy || !v.code.trim()}>Join a workspace</button>
      </form>
      <h3>Signed-in browsers</h3>
      <ul class="rows">{sessions.map(s => <li key={s.id}><span>{s.device}</span><span class="quiet">{s.current ? 'This browser' : `Last used ${when(s.seenAt)}`}</span></li>)}</ul>
      {others > 0 && <button type="button" disabled={busy} onClick={() => run('end-other-sessions', {}, 'The other browsers are signed out.')}>Sign out the others</button>}
      <details><summary>Change password</summary>
        <form class="stack" onSubmit={async e => { e.preventDefault(); if (v.password !== v.again) return say('The two new passwords are different.', true); if (await run('change-password', { old: v.old, password: v.password }, 'Password changed. Other browsers were signed out.')) setV(o => ({ ...o, old: '', password: '', again: '' })) }}>
          <label class="field">Current password<input type="password" required autocomplete="current-password" {...field('old')} /></label>
          <label class="field">New password<input type="password" required minLength={10} autocomplete="new-password" {...field('password')} /></label>
          <label class="field">New password again<input type="password" required autocomplete="new-password" {...field('again')} /></label>
          <button disabled={busy}>Change password</button>
        </form></details>
      <details><summary>Delete your account</summary>
        <form class="stack" onSubmit={async e => { e.preventDefault(); if (await run('delete-account', { password: v.leave })) location.reload() }}>
          <p>Your account and access are removed. Work you added to shared workspaces stays there.</p>
          <label class="field">Password<input type="password" required autocomplete="current-password" {...field('leave')} /></label>
          <button class="danger" disabled={busy}>Delete account</button>
        </form></details>
    </div>
  )
}
