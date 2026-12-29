import { useState } from 'preact/hooks'
import type { AuthAction, AuthStatus, Client } from '../client.ts'

type Mode = 'setup' | 'sign-in' | 'join' | 'recover'
const TEXT: Record<Mode, { title: string; lead: string; button: string }> = {
  setup: { title: 'Create your account', lead: 'This is the first account on this computer. It keeps your work apart from anyone else who uses Genesis here.', button: 'Create account' },
  'sign-in': { title: 'Sign in to Genesis', lead: '', button: 'Sign in' },
  join: { title: 'Join with an invitation', lead: 'Someone who owns a workspace here gave you a code. If you already have an account, sign in first and enter the code under Workspace.', button: 'Join' },
  recover: { title: 'Set a new password', lead: 'On the computer Genesis runs on, double-click “Reset password” in the Genesis folder. It shows a code that works for one hour.', button: 'Set password' },
}

export function SignIn({ client, first, onDone }: { client: Client; first: boolean; onDone(s: AuthStatus): void }) {
  const [mode, setMode] = useState<Mode>(first ? 'setup' : 'sign-in')
  const [v, setV] = useState({ name: '', password: '', again: '', code: '' })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const t = TEXT[mode], fresh = mode !== 'sign-in'
  const field = (k: keyof typeof v) => ({ value: v[k], onInput: (e: { currentTarget: HTMLInputElement }) => { const x = e.currentTarget.value; setV(o => ({ ...o, [k]: x })) } })
  const change = (m: Mode) => { setMode(m); setError(''); setV(o => ({ ...o, password: '', again: '' })) }
  async function submit(e: Event) {
    e.preventDefault()
    if (fresh && v.password !== v.again) return setError('The two passwords are different.')
    setBusy(true)
    setError('')
    try { onDone((await client.auth!(mode as AuthAction, { name: v.name, password: v.password, code: v.code })).status) } catch (x) { setError(x instanceof Error ? x.message : 'That did not work.') } finally { setBusy(false) }
  }
  return (
    <main class="signin">
      <form onSubmit={submit}>
        <h1>{t.title}</h1>
        {t.lead && <p>{t.lead}</p>}
        {(mode === 'join' || mode === 'recover') && <label key="code" class="field">Code<input required autocomplete="off" autocapitalize="characters" spellcheck={false} {...field('code')} /></label>}
        {mode !== 'recover' && <label key="name" class="field">Name<input required maxLength={60} autocomplete="username" {...field('name')} /></label>}
        <label key="password" class="field">{fresh ? 'New password' : 'Password'}<input required type="password" minLength={fresh ? 10 : undefined} autocomplete={fresh ? 'new-password' : 'current-password'} {...field('password')} /></label>
        {fresh && <><label class="field">New password again<input required type="password" autocomplete="new-password" {...field('again')} /></label><p class="quiet">At least 10 characters. A few unrelated words work well.</p></>}
        {error && <p class="problem" role="alert">{error}</p>}
        <button class="primary" disabled={busy}>{busy ? 'One moment…' : t.button}</button>
        {!first && <p class="actions">{(['sign-in', 'join', 'recover'] as const).filter(m => m !== mode).map(m => <button key={m} type="button" class="link" onClick={() => change(m)}>{{ 'sign-in': 'Sign in', join: 'I have an invitation', recover: 'Forgot password' }[m]}</button>)}</p>}
      </form>
    </main>
  )
}
